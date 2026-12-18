package scanner

import (
	"context"
	"fmt"
	"net/netip"
	"strings"
	"testing"

	"github.com/castorice/Castorice-WebRuleAnalyzer/backend/internal/model"
	"github.com/castorice/Castorice-WebRuleAnalyzer/backend/internal/security"
	"github.com/chromedp/cdproto/network"
	"github.com/chromedp/cdproto/page"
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
	if len(r.task.Pages) != 3 || !r.pageLimit || r.task.Pages[0].Visits != 2 || r.task.Pages[1].Visits != 1 {
		t.Fatalf("unexpected navigation coverage: %+v", r.task.Pages)
	}
}

func TestInteractiveRoutesAfterPausedNavigation(t *testing.T) {
	r := newRuntime(model.ScanTask{Options: model.ScanOptions{Mode: "interactive", MaxPages: 2}})
	r.task.CurrentPage = "https://example.test/start"
	r.saveInteractivePage(navigationURL(r.task.CurrentPage), model.PageRecord{Status: "visited"})
	r.task.RecordingPaused = true
	r.onEvent(&network.EventRequestWillBeSent{RequestID: "paused", Type: network.ResourceTypeDocument,
		Request: &network.Request{URL: "https://example.test/private", Method: "GET"}})
	r.onEvent(&network.EventResponseReceived{RequestID: "paused", Response: &network.Response{Status: 200}})
	r.onEvent(&network.EventLoadingFinished{RequestID: "paused"})
	r.onEvent(&page.EventNavigatedWithinDocument{URL: "https://example.test/hidden"})
	if len(r.task.Pages) != 1 || len(r.requests) != 0 || r.task.CurrentPage != "https://example.test/start" {
		t.Fatalf("paused document entered the recording: %+v", r.task)
	}
	r.task.RecordingPaused = false
	r.onEvent(&page.EventNavigatedWithinDocument{URL: "https://example.test/resumed"})
	if !r.pageLimit || len(r.task.Pages) != 2 || r.task.Pages[1].URL != "https://example.test/resumed" {
		t.Fatalf("route after resuming was lost: %+v", r.task.Pages)
	}
}

func TestInteractivePageLimitFreezesRoutes(t *testing.T) {
	r := newRuntime(model.ScanTask{MainStatus: 200, Options: model.ScanOptions{Mode: "interactive", MaxPages: 2}})
	r.rootTab.pageRequest = "main"
	r.rootTab.pageURL = navigationURL("https://example.test/")
	for _, path := range []string{"two", "three", "four"} {
		r.onEvent(&page.EventNavigatedWithinDocument{URL: "https://example.test/" + path})
	}
	r.finishInteractiveDocument(&r.rootTab, nil, false)
	r.onEvent(&page.EventNavigatedWithinDocument{URL: "https://example.test/late"})
	r.onEvent(&page.EventNavigatedWithinDocument{URL: "https://example.test/"})
	if len(r.task.Pages) != 2 || r.task.CurrentPage != "https://example.test/two" || r.task.Pages[0].Visits != 1 {
		t.Fatalf("late route changed the capped page ledger: %+v", r.task)
	}
	select {
	case <-r.pageLimitReached:
	default:
		t.Fatal("missing immediate page limit notification")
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

func TestPageRevisitKeepsSuccessfulCount(t *testing.T) {
	r := newRuntime(model.ScanTask{Options: model.ScanOptions{MaxPages: 4}})
	page := navigationURL("https://example.test/")
	r.saveInteractivePage(page, model.PageRecord{Status: "visited"})
	r.saveInteractivePage(page, model.PageRecord{Status: "failed"})
	task := r.snapshot()
	if len(task.Pages) != 1 || task.Pages[0].Visits != 1 || task.Summary.VisitedPages != 1 || task.Summary.FailedPages != 1 {
		t.Fatalf("inconsistent revisit: %+v", task)
	}
}

func TestPageVisitsSurviveManySkippedLinks(t *testing.T) {
	r := newRuntime(model.ScanTask{Options: model.ScanOptions{MaxPages: 2}})
	for i := 0; i < 1100; i++ {
		r.page(fmt.Sprintf("https://example.test/path/%d", i), 1, "skipped", "fixture")
	}
	for _, url := range []string{"https://example.test/one", "https://example.test/two"} {
		r.page(url, 1, "visiting", "")
		r.page(url, 1, "visited", "")
	}
	if len(r.task.Pages) > 1000 || r.snapshot().Summary.VisitedPages != 2 {
		t.Fatal("skipped links displaced visits")
	}
}

func TestRoutesDuringInitialDocument(t *testing.T) {
	for _, status := range []int{200, 503} {
		r := newRuntime(model.ScanTask{MainStatus: status, Options: model.ScanOptions{Mode: "interactive", MaxPages: 4}})
		r.rootTab.pageRequest = "main"
		r.rootTab.pageURL = navigationURL("https://example.test/")
		for _, path := range []string{"", "a", "b", "a", "a"} {
			r.onEvent(&page.EventNavigatedWithinDocument{URL: "https://example.test/" + path})
		}
		r.finishInteractiveDocument(&r.rootTab, nil, false)
		pages := r.task.Pages
		if status == 200 && (len(pages) != 3 || pages[0].Visits != 1 || pages[1].Visits != 2 || pages[2].Visits != 1) {
			t.Fatalf("wrong early route visits: %+v", pages)
		}
		if status == 503 && (len(pages) != 1 || pages[0].Visits != 0) {
			t.Fatalf("failed document produced visits: %+v", pages)
		}
	}
}
