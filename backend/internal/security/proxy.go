package security

import (
	"context"
	"errors"
	"io"
	"net"
	"net/http"
	"strings"
	"sync"
	"time"

	"github.com/castorice/Castorice-WebRuleAnalyzer/backend/internal/model"
)

// A browser keeps HTTPS tunnels open for reuse well after a page loads.
// Idle tunnels must not consume the budget for establishing new connections.
const (
	maxProxyConnections = 256
	maxProxyDials       = 64
	proxyQueueWait      = 5 * time.Second
)

// GuardProxy tunnels TLS without decrypting it. The actual TCP destination is
// always resolved and pinned by Policy, including redirects and subresources.
type GuardProxy struct {
	Address   string
	policy    Policy
	ctx       context.Context
	cancel    context.CancelFunc
	server    *http.Server
	transport *http.Transport
	mu        sync.Mutex
	conns     map[net.Conn]bool
	slots     chan struct{}
	dials     chan struct{}
	waiting   chan struct{}
	onBlock   func(string)
	failures  map[string]*model.Diagnostic
}

func StartProxy(parent context.Context, p Policy, onBlock func(string)) (*GuardProxy, error) {
	listener, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		return nil, err
	}
	ctx, cancel := context.WithCancel(parent)
	proxy := &GuardProxy{
		Address: listener.Addr().String(), policy: p, ctx: ctx, cancel: cancel,
		conns: map[net.Conn]bool{}, failures: map[string]*model.Diagnostic{}, onBlock: onBlock,
		slots: make(chan struct{}, maxProxyConnections), dials: make(chan struct{}, maxProxyDials),
		waiting: make(chan struct{}, maxProxyDials),
	}
	proxy.transport = &http.Transport{DialContext: proxy.dial, Proxy: nil, MaxIdleConns: 64, MaxConnsPerHost: 16, IdleConnTimeout: 20 * time.Second, ResponseHeaderTimeout: 30 * time.Second, ForceAttemptHTTP2: false}
	proxy.server = &http.Server{Handler: proxy, ReadHeaderTimeout: 10 * time.Second, MaxHeaderBytes: 64 << 10, BaseContext: func(net.Listener) context.Context { return ctx }}
	go func() { _ = proxy.server.Serve(listener) }()
	return proxy, nil
}

func (p *GuardProxy) Close() {
	p.cancel()
	_ = p.server.Close()
	p.transport.CloseIdleConnections()
	p.mu.Lock()
	defer p.mu.Unlock()
	for c := range p.conns {
		_ = c.Close()
	}
}

func (p *GuardProxy) track(c net.Conn, add bool) {
	p.mu.Lock()
	defer p.mu.Unlock()
	if add {
		if p.ctx.Err() != nil {
			_ = c.Close()
			return
		}
		p.conns[c] = true
	} else {
		delete(p.conns, c)
	}
}
func (p *GuardProxy) block(w http.ResponseWriter, err error) {
	d := Explain(err)
	if d.Host != "" {
		p.mu.Lock()
		if len(p.failures) >= 1024 {
			p.failures = map[string]*model.Diagnostic{}
		}
		p.failures[d.Host] = d
		p.mu.Unlock()
	}
	if p.onBlock != nil {
		p.onBlock(RedactText(err.Error()))
	}
	http.Error(w, d.Message, http.StatusBadGateway)
}

func (p *GuardProxy) FailureFor(host string) *model.Diagnostic {
	p.mu.Lock()
	defer p.mu.Unlock()
	if d := p.failures[host]; d != nil {
		copy := *d
		return &copy
	}
	return nil
}
func (p *GuardProxy) connected(address string) {
	host, _, err := net.SplitHostPort(address)
	if err != nil {
		return
	}
	p.mu.Lock()
	delete(p.failures, host)
	p.mu.Unlock()
}

func (p *GuardProxy) dial(ctx context.Context, network, address string) (net.Conn, error) {
	select {
	case p.dials <- struct{}{}:
		defer func() { <-p.dials }()
	case <-ctx.Done():
		return nil, ctx.Err()
	case <-p.ctx.Done():
		return nil, p.ctx.Err()
	}
	// Transport can detach its dial from a request's cancellation.
	dialCtx, cancel := context.WithCancel(ctx)
	defer cancel()
	stop := context.AfterFunc(p.ctx, cancel)
	defer stop()
	return p.policy.DialContext(dialCtx, network, address)
}

func (p *GuardProxy) acquire(ctx context.Context) bool {
	select {
	case p.slots <- struct{}{}:
		return true
	default:
	}
	select {
	case p.waiting <- struct{}{}:
		defer func() { <-p.waiting }()
	default:
		return false
	}
	timer := time.NewTimer(proxyQueueWait)
	defer timer.Stop()
	select {
	case p.slots <- struct{}{}:
		return true
	case <-p.ctx.Done():
	case <-ctx.Done():
	case <-timer.C:
	}
	return false
}

func (p *GuardProxy) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	if !p.acquire(r.Context()) {
		if p.ctx.Err() == nil && r.Context().Err() == nil {
			p.block(w, Fail("proxy_capacity", "proxy", "受控浏览器连接繁忙，部分资源未能加载", "请关闭暂时不用的受控标签页后重试。", r.URL.Hostname(), nil))
		}
		return
	}
	defer func() { <-p.slots }()
	if r.Method == http.MethodConnect {
		destination := r.Host
		if _, _, err := net.SplitHostPort(destination); err != nil {
			p.block(w, errors.New("CONNECT 地址无效"))
			return
		}
		upstream, err := p.dial(r.Context(), "tcp", destination)
		if err != nil {
			if r.Context().Err() == nil {
				p.block(w, err)
			}
			return
		}
		defer upstream.Close()
		p.connected(destination)
		hijacker, ok := w.(http.Hijacker)
		if !ok {
			return
		}
		client, buffer, err := hijacker.Hijack()
		if err != nil {
			return
		}
		defer client.Close()
		p.track(client, true)
		p.track(upstream, true)
		defer p.track(client, false)
		defer p.track(upstream, false)
		_, _ = buffer.WriteString("HTTP/1.1 200 Connection Established\r\n\r\n")
		if buffer.Flush() != nil {
			return
		}
		done := make(chan struct{})
		go func() { _, _ = io.Copy(upstream, buffer); _ = upstream.Close(); close(done) }()
		_, _ = io.Copy(client, upstream)
		_ = client.Close()
		_ = upstream.Close()
		<-done
		return
	}
	if r.URL.Scheme != "http" || r.URL.Host == "" {
		p.block(w, errors.New("代理仅接受 HTTP 或 CONNECT"))
		return
	}
	r.RequestURI = ""
	r.Header.Del("Proxy-Connection")
	r.Header.Del("Proxy-Authorization")
	response, err := p.transport.RoundTrip(r)
	if err != nil {
		if r.Context().Err() == nil {
			p.block(w, err)
		}
		return
	}
	defer response.Body.Close()
	if response.StatusCode == http.StatusSwitchingProtocols {
		upstream, ok := response.Body.(io.ReadWriteCloser)
		if !ok {
			return
		}
		client, buffer, err := w.(http.Hijacker).Hijack()
		if err != nil {
			return
		}
		defer client.Close()
		p.track(client, true)
		defer p.track(client, false)
		_, _ = buffer.WriteString("HTTP/1.1 101 Switching Protocols\r\n")
		_ = response.Header.Write(buffer)
		_, _ = buffer.WriteString("\r\n")
		_ = buffer.Flush()
		done := make(chan struct{})
		go func() { _, _ = io.Copy(upstream, buffer); _ = upstream.Close(); close(done) }()
		_, _ = io.Copy(client, upstream)
		_ = client.Close()
		_ = upstream.Close()
		<-done
		return
	}
	for key, values := range response.Header {
		if strings.EqualFold(key, "Connection") {
			continue
		}
		for _, v := range values {
			w.Header().Add(key, v)
		}
	}
	w.WriteHeader(response.StatusCode)
	_, _ = io.Copy(w, response.Body)
}
