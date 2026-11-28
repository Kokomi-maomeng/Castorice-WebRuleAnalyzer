package scanner

import (
	"context"
	"net/netip"
	"strings"
	"testing"

	"github.com/castorice/Castorice-WebRuleAnalyzer/backend/internal/model"
	"github.com/castorice/Castorice-WebRuleAnalyzer/backend/internal/security"
)

func TestPageCoverageSeparatesRedactedPages(t *testing.T) {
	r := newRuntime(model.ScanTask{Options: model.ScanOptions{MaxPages: 3}})
	one := navigationURL("https://example.com/articles?page=1")
	two := navigationURL("https://example.com/articles?page=2")
	if one.display != two.display || one.key == two.key {
		t.Fatal("display and navigation identity must be independent")
	}
	r.saveInteractivePage(one, model.PageRecord{Status: "visited"})
	r.saveInteractivePage(two, model.PageRecord{Status: "visited"})
	r.saveInteractivePage(one, model.PageRecord{Status: "visited"})
	r.saveInteractivePage(navigationURL("https://example.com/#/articles?page=3"), model.PageRecord{Status: "visited"})
	if len(r.task.Pages) != 3 || !r.pageLimit {
		t.Fatalf("unexpected navigation coverage: %+v", r.task.Pages)
	}
}

func TestTaskSnapshotWaitsForFinalSave(t *testing.T) {
	r := newRuntime(model.ScanTask{Status: "completed", EndReason: "done"})
	r.statusUntilSaved = "running"
	if task := r.snapshot(); !task.Active() || task.EndReason != "" {
		t.Fatalf("uncommitted task appeared terminal: %+v", task)
	}
	r.statusUntilSaved = ""
	if task := r.snapshot(); task.Active() || task.EndReason != "done" {
		t.Fatalf("committed terminal task was not published: %+v", task)
	}
}

func TestSkippedNonWebLinksStoreOnlyDisplayPlaceholder(t *testing.T) {
	r := newRuntime(model.ScanTask{})
	for _, link := range []string{"mailto:audit@example.test", "data:text/plain,example sample"} {
		r.page(link, 1, "skipped", "非 HTTP(S) 链接")
	}
	if len(r.task.Pages) != 1 || strings.Contains(r.task.Pages[0].URL, "example") ||
		r.task.Pages[0].Reason != "非 HTTP(S) 链接" {
		t.Fatalf("unexpected stored skipped links: %+v", r.task.Pages)
	}
}

type auditResolver struct {
	count int
	ips   []netip.Addr
}

func (r *auditResolver) LookupNetIP(context.Context, string, string) ([]netip.Addr, error) {
	r.count++
	return r.ips, nil
}

func TestDiagnosisSharesAnswerSetAndSuppressesExternalLookup(t *testing.T) {
	resolver := &auditResolver{}
	for range 17 {
		resolver.ips = append(resolver.ips, netip.MustParseAddr("198.18.0.1"))
	}
	resolver.ips = append(resolver.ips, netip.MustParseAddr("10.2.0.2"))
	m := Manager{engine: Engine{Policy: security.Policy{Resolver: resolver}}}
	options := model.DefaultOptions()
	options.DNSMode = "secure"
	result, err := m.Diagnose(t.Context(), "https://example.com/", options, true, "direct")
	if err != nil || resolver.count != 1 || result.SecureQueried || result.Connected || result.SystemTCP.Connected ||
		result.HTTP3 == nil || result.HTTP3.OriginPort != "443" || result.HTTP3.Diagnostic == nil || result.HTTP3.Diagnostic.Stage != "safety" {
		t.Fatalf("mixed answer was not kept local: %+v, lookups=%d, err=%v", result, resolver.count, err)
	}
	if !hasOnlyFakeAndPublic([]netip.Addr{netip.MustParseAddr("198.18.0.1"), netip.MustParseAddr("1.1.1.1")}, security.Policy{}) {
		t.Fatal("a known Fake-IP with a public answer should allow the configured fallback")
	}
}
