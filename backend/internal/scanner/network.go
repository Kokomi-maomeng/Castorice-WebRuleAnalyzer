package scanner

import (
	"context"
	"errors"
	"net"
	"net/netip"
	"strings"
	"sync"
	"time"

	"github.com/castorice/Castorice-WebRuleAnalyzer/backend/internal/domain"
	"github.com/castorice/Castorice-WebRuleAnalyzer/backend/internal/model"
	"github.com/castorice/Castorice-WebRuleAnalyzer/backend/internal/security"
	"github.com/castorice/Castorice-WebRuleAnalyzer/backend/internal/storage"
)

func (m *Manager) History(q string, limit, offset int) (storage.HistoryPage, error) {
	page, err := m.store.History(q, limit, offset)
	if err != nil {
		return page, err
	}
	m.mu.Lock()
	r := m.active
	m.mu.Unlock()
	if r != nil {
		task := r.snapshot()
		for i, old := range page.Items {
			if old.ID == task.ID {
				page.Items[i] = task
			}
		}
	}
	return page, nil
}
func (m *Manager) DeleteHistory(ids []string, all bool) (storage.HistoryDeletion, error) {
	m.mu.Lock()
	defer m.mu.Unlock()
	activeID := ""
	if m.active != nil {
		activeID = m.active.task.ID
	}
	return m.store.DeleteHistory(ids, all, activeID)
}

func (m *Manager) Diagnose(ctx context.Context, raw string, o model.ScanOptions, compareSecure bool, http3Mode string) (model.NetworkDiagnosis, error) {
	result := model.NetworkDiagnosis{DNSMode: o.DNSMode, DNSProvider: o.DNSProvider, Route: "系统网络（可由 TUN 接管）"}
	if err := ValidateOptions(o); err != nil {
		return result, err
	}
	if http3Mode != "" && http3Mode != "selected" && http3Mode != "direct" {
		return result, security.Fail("invalid_http3_mode", "input", "未知的 HTTP/3 探测路径", "", "", nil)
	}
	u, err := domain.NormalizeURL(raw)
	if err != nil {
		return result, security.Fail("invalid_url", "input", err.Error(), "请输入有效的 HTTP(S) 网站地址。", "", nil)
	}
	host := u.Hostname()
	result.URL = security.RedactURL(u.String())
	result.Host = host
	if result.DNSProvider == "" {
		result.DNSProvider = "cloudflare"
	}
	if o.UpstreamProxy != "" {
		result.Route = "本机 " + strings.ToUpper(strings.Split(o.UpstreamProxy, ":")[0]) + " 代理"
	}
	port := u.Port()
	if port == "" {
		port = "443"
		if u.Scheme == "http" {
			port = "80"
		}
	}
	ctx, cancel := context.WithTimeout(ctx, 25*time.Second)
	defer cancel()

	check := func(p security.Policy) model.DNSCheck {
		ips, e := p.Resolve(ctx, host, port)
		out := model.DNSCheck{Addresses: []string{}, Diagnostic: security.Explain(e)}
		for _, ip := range ips {
			out.Addresses = append(out.Addresses, ip.String())
		}
		if out.Diagnostic != nil {
			out.Addresses = append(out.Addresses, out.Diagnostic.Addresses...)
		}
		return out
	}
	system := m.engine.Policy
	system.UpstreamProxy = o.UpstreamProxy
	lookup := newDiagnosisLookup(host, system.Resolver)
	system.Resolver = lookup
	result.System = check(system)
	selected, selectedDNS := system, "system"
	result.Effective = result.System
	wantsSecure := o.DNSMode == "secure" || compareSecure
	fakeOnlyOrPublic := hasOnlyFakeAndPublic(lookup.ips, system)
	autoFallback := o.DNSMode != "system" && o.DNSMode != "secure" && fakeOnlyOrPublic
	if wantsSecure || autoFallback {
		if lookup.attempted && (result.System.Diagnostic == nil || result.System.Diagnostic.Stage != "safety" || fakeOnlyOrPublic) {
			resolver := security.NewResolver("secure", o.DNSProvider, o.UpstreamProxy)
			defer resolver.Close()
			secure := system
			secure.Resolver = newDiagnosisLookup(host, resolver)
			result.SecureQueried = true
			secureCheck := check(secure)
			result.Secure = &secureCheck
			if o.DNSMode == "secure" || autoFallback {
				selected, selectedDNS = secure, "secure"
				result.Effective = secureCheck
			}
		} else {
			result.SecureNote = "目标不需要域名解析，或系统解析指向受限地址。本次未向独立 DNS 查询名称。"
		}
	}
	result.EffectiveDNS = selectedDNS
	dnsLabel := "系统 DNS"
	if selectedDNS == "secure" {
		dnsLabel = "独立安全 DNS"
		if autoFallback {
			dnsLabel += "（检测到 Fake-IP 后回退）"
		}
	}
	result.Route += " · " + dnsLabel

	var http3Result chan model.HTTP3Diagnosis
	if http3Mode != "" {
		http3Result = make(chan model.HTTP3Diagnosis, 1)
		go func() { http3Result <- diagnoseHTTP3(ctx, u, selected, dnsLabel, http3Mode) }()
	}
	testTCP := func(policy security.Policy, dns model.DNSCheck) model.TCPCheck {
		if dns.Diagnostic != nil {
			return model.TCPCheck{Diagnostic: dns.Diagnostic}
		}
		connectCtx, stop := context.WithTimeout(ctx, 8*time.Second)
		defer stop()
		conn, err := policy.DialContext(connectCtx, "tcp", net.JoinHostPort(host, port))
		if err != nil {
			return model.TCPCheck{Diagnostic: security.Explain(err)}
		}
		_ = conn.Close()
		return model.TCPCheck{Connected: true}
	}
	effective := make(chan model.TCPCheck, 1)
	if selectedDNS != "system" {
		go func() { effective <- testTCP(selected, result.Effective) }()
	}
	result.SystemTCP = testTCP(system, result.System)
	connection := result.SystemTCP
	if selectedDNS != "system" {
		connection = <-effective
	}
	result.Connected, result.Connection = connection.Connected, connection.Diagnostic
	if http3Result != nil {
		outcome := <-http3Result
		result.HTTP3 = &outcome
	}
	return result, nil
}

// Keep the complete answer set for the privacy decision. Diagnostic displays
// may truncate addresses, and TCP and HTTP/3 use the same resolved snapshot.
type diagnosisLookup struct {
	host      string
	resolver  security.Resolver
	once      sync.Once
	attempted bool
	ips       []netip.Addr
	err       error
}

func newDiagnosisLookup(host string, resolver security.Resolver) *diagnosisLookup {
	if resolver == nil {
		resolver = net.DefaultResolver
	}
	return &diagnosisLookup{host: host, resolver: resolver}
}

func (d *diagnosisLookup) LookupNetIP(ctx context.Context, network, host string) ([]netip.Addr, error) {
	if host != d.host {
		return nil, errors.New("诊断地址与已校验目标不一致")
	}
	d.once.Do(func() {
		d.attempted = true
		d.ips, d.err = d.resolver.LookupNetIP(ctx, network, host)
	})
	return append([]netip.Addr(nil), d.ips...), d.err
}

func hasOnlyFakeAndPublic(addresses []netip.Addr, policy security.Policy) bool {
	hasFake := false
	for _, ip := range addresses {
		if security.IsFakeAddress(ip) {
			hasFake = true
		} else if !policy.AllowsAddress(ip) {
			return false
		}
	}
	return hasFake
}
