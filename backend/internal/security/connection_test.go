package security

import (
	"bufio"
	"context"
	"fmt"
	"net"
	"net/http"
	"net/http/httptest"
	"net/netip"
	"net/url"
	"sync/atomic"
	"testing"
	"time"

	"golang.org/x/net/dns/dnsmessage"
)

// Keep idle browser tunnels alive while another tab starts fetching assets.
func TestGuardAllowsNewTabWithIdleTunnels(t *testing.T) {
	site := httptest.NewServer(http.NotFoundHandler())
	defer site.Close()
	u, _ := url.Parse(site.URL)
	p, err := StartProxy(t.Context(), Policy{TestAllow: map[string]bool{u.Host: true}}, nil)
	if err != nil {
		t.Fatal(err)
	}
	defer p.Close()
	for i := 0; i < 72; i++ {
		conn, err := net.DialTimeout("tcp", p.Address, 2*time.Second)
		if err != nil {
			t.Fatal(err)
		}
		defer conn.Close()
		_ = conn.SetDeadline(time.Now().Add(3 * time.Second))
		if _, err = fmt.Fprintf(conn, "CONNECT %s HTTP/1.1\r\nHost: %s\r\n\r\n", u.Host, u.Host); err != nil {
			t.Fatal(err)
		}
		res, err := http.ReadResponse(bufio.NewReader(conn), &http.Request{Method: http.MethodConnect})
		if err != nil {
			t.Fatal(err)
		}
		if res.StatusCode != http.StatusOK {
			t.Fatalf("tunnel %d failed: %s", i+1, res.Status)
		}
	}
	if len(p.slots) != 72 || len(p.dials) != 0 {
		t.Fatalf("open=%d dialing=%d", len(p.slots), len(p.dials))
	}
}

func TestProxyQueueReleasesOnCapacityAndCancellation(t *testing.T) {
	p := &GuardProxy{ctx: t.Context(), slots: make(chan struct{}, 1), waiting: make(chan struct{}, 1)}
	p.slots <- struct{}{}
	waiter := func(ctx context.Context) <-chan bool {
		done := make(chan bool, 1)
		go func() { done <- p.acquire(ctx) }()
		deadline := time.Now().Add(time.Second)
		for len(p.waiting) == 0 {
			if time.Now().After(deadline) {
				t.Fatal("request did not queue")
			}
			time.Sleep(time.Millisecond)
		}
		return done
	}
	next := waiter(t.Context())
	if p.acquire(t.Context()) {
		t.Fatal("queue was not bounded")
	}
	<-p.slots
	if !<-next {
		t.Fatal("did not use released capacity")
	}
	ctx, cancel := context.WithCancel(t.Context())
	next = waiter(ctx)
	cancel()
	if <-next || len(p.waiting) != 0 || len(p.slots) != 1 {
		t.Fatal("cancelled waiter leaked capacity")
	}
}

func TestSecureLookupCoalescesWithoutSkippingChecks(t *testing.T) {
	r := NewResolver("auto", "", "")
	defer r.Close()
	var checks, calls atomic.Int32
	r.System = resolverFunc(func(context.Context, string, string) ([]netip.Addr, error) {
		checks.Add(1)
		return []netip.Addr{netip.MustParseAddr("198.18.2.1")}, nil
	})
	dnsFixture(r, dnsmessage.RCodeSuccess, false, [4]byte{8, 8, 8, 8})
	transport := r.client.Transport
	started := make(chan struct{}, 32)
	release := make(chan struct{})
	r.client.Transport = roundTripFunc(func(req *http.Request) (*http.Response, error) {
		calls.Add(1)
		started <- struct{}{}
		select {
		case <-release:
			return transport.RoundTrip(req)
		case <-req.Context().Done():
			return nil, req.Context().Err()
		}
	})
	results := make(chan []netip.Addr, 12)
	lookup := func() {
		ips, _ := (Policy{Resolver: r}).Resolve(t.Context(), "cdn.example", "443")
		results <- ips
	}
	go lookup()
	<-started
	ctx, cancel := context.WithTimeout(t.Context(), 20*time.Millisecond)
	defer cancel()
	if _, err := r.LookupNetIP(ctx, "ip", "cdn.example"); err == nil {
		t.Fatal("cancelled waiter returned an answer")
	}
	for i := 1; i < cap(results); i++ {
		go lookup()
	}
	deadline := time.Now().Add(time.Second)
	for checks.Load() < 13 && time.Now().Before(deadline) {
		time.Sleep(time.Millisecond)
	}
	close(release)
	for i := 0; i < cap(results); i++ {
		ips := <-results
		if len(ips) != 1 || ips[0].String() != "8.8.8.8" {
			t.Fatal("independent copy missing", ips)
		}
		ips[0] = netip.Addr{}
	}
	if checks.Load() != 13 || calls.Load() != 2 {
		t.Fatalf("system=%d independent=%d", checks.Load(), calls.Load())
	}
	r.System = resolverFunc(func(context.Context, string, string) ([]netip.Addr, error) {
		return []netip.Addr{netip.MustParseAddr("127.0.0.1")}, nil
	})
	if _, err := (Policy{Resolver: r}).Resolve(t.Context(), "cdn.example", "443"); err == nil {
		t.Fatal("cache masked private system answer")
	}
}
