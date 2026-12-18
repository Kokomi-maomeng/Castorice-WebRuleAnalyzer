package scanner

import (
	"strings"
	"testing"
	"time"

	"github.com/castorice/Castorice-WebRuleAnalyzer/backend/internal/model"
	"github.com/castorice/Castorice-WebRuleAnalyzer/backend/internal/storage"
	"github.com/chromedp/cdproto/cdp"
	"github.com/chromedp/cdproto/network"
	"github.com/chromedp/cdproto/page"
)

func TestNavigationTimeoutScope(t *testing.T) {
	r := newRuntime(model.ScanTask{Options: model.DefaultOptions()})
	r.rootTab.mainFrame = "root"
	send := func(id network.RequestID, loader cdp.LoaderID, kind network.ResourceType) {
		r.onEvent(&network.EventRequestWillBeSent{RequestID: id, LoaderID: loader, FrameID: "root", Type: kind, Request: &network.Request{URL: "https://site.test/" + string(id), Method: "GET"}})
	}
	send("main", "new", network.ResourceTypeDocument)
	r.onEvent(&network.EventResponseReceived{RequestID: "main", FrameID: "root", Type: network.ResourceTypeDocument, Response: &network.Response{Status: 200}})
	r.onEvent(&page.EventFrameNavigated{Frame: &cdp.Frame{ID: "root", LoaderID: "new"}})
	r.onEvent(&network.EventLoadingFinished{RequestID: "main"})
	send("other", "old", network.ResourceTypeImage)
	send("poll", "new", network.ResourceTypeFetch)
	send("font", "new", network.ResourceTypeFont)
	r.onEvent(&network.EventLoadingFinished{RequestID: "font"})
	send("style", "new", network.ResourceTypeStylesheet)
	send("picture", "new", network.ResourceTypeImage)
	r.onEvent(&network.EventResponseReceived{RequestID: "picture", Response: &network.Response{Status: 200}})
	if opened, note := r.navigationDeadline(time.Now()); !opened || !strings.Contains(note, "2 个资源超时") {
		t.Fatal(opened, note)
	}
	r.onEvent(&network.EventLoadingFailed{RequestID: "picture", Canceled: true, ErrorText: "net::ERR_ABORTED"})
	r.onEvent(&network.EventLoadingFinished{RequestID: "style"})
	for id, want := range map[network.RequestID]string{"main": "finished", "font": "finished", "poll": "pending", "other": "pending", "style": "timed_out", "picture": "timed_out"} {
		if req := r.requests[r.rootTab.active[id]]; req.State != want || (id == "picture" && req.StatusCode != 200) {
			t.Fatalf("wrong state: %+v", req)
		}
	}
	for _, status := range []string{"failed", "timed_out"} {
		if _, n := r.requestsPage(storage.RequestFilter{Status: status, Limit: 10}); n != 2 {
			t.Fatalf("filter %s: %d", status, n)
		}
	}
}

func TestBrowserReportedTimeoutIsDistinctFromCancellation(t *testing.T) {
	r := newRuntime(model.ScanTask{Options: model.ScanOptions{Mode: "interactive"}})
	for i, failure := range []string{"net::ERR_CONNECTION_TIMED_OUT", "net::ERR_TIMED_OUT", "net::ERR_ABORTED", "net::ERR_CONNECTION_RESET"} {
		id := network.RequestID(failure)
		r.onEvent(&network.EventRequestWillBeSent{RequestID: id, Type: network.ResourceTypeImage, Request: &network.Request{URL: "https://site.test/file"}})
		r.onEvent(&network.EventLoadingFailed{RequestID: id, ErrorText: failure, Canceled: i == 2})
	}
	if summary := r.snapshot().Summary; summary.TimedOut != 2 || summary.ConnectionFailed != 4 || summary.FailedPages != 0 {
		t.Fatal(summary)
	}
}

func TestRedirectAtRequestLimitPreservesPreviousHop(t *testing.T) {
	r := newRuntime(model.ScanTask{ID: "synthetic-request-limit"})
	for i := 0; i < MaxRequests-1; i++ {
		r.requests[string(rune(i+1))] = model.NetworkRequest{}
	}
	r.add(&r.rootTab, "redirect", "https://old.example/", "GET", "Document", "", "", time.Now(), 1)
	key := r.rootTab.active["redirect"]
	r.response(&r.rootTab, "redirect", &network.Response{Status: 302})
	r.finish(&r.rootTab, "redirect", 2, "redirected", "")
	r.add(&r.rootTab, "redirect", "https://new.example/", "GET", "Document", "", "", time.Now(), 2)
	r.response(&r.rootTab, "redirect", &network.Response{Status: 200})
	r.finish(&r.rootTab, "redirect", 3, "finished", "")
	old := r.requests[key]
	if old.StatusCode != 302 || old.State != "redirected" || !r.limit || r.rootTab.active["redirect"] != "" {
		t.Fatalf("redirect overwritten: %+v", old)
	}
}

func TestPauseKeepsTerminalEventsWithoutRecordingNewRequests(t *testing.T) {
	r := newRuntime(model.ScanTask{ID: "interactive", Options: model.ScanOptions{Mode: "interactive"}})
	send := func(id network.RequestID, url string, redirect *network.Response) {
		r.onEvent(&network.EventRequestWillBeSent{
			RequestID: id, Request: &network.Request{URL: url, Method: "GET"},
			Type: network.ResourceTypeFetch, RedirectResponse: redirect,
		})
	}
	finish := func(id network.RequestID) {
		r.onEvent(&network.EventResponseReceived{RequestID: id, Response: &network.Response{Status: 200}})
		r.onEvent(&network.EventLoadingFinished{RequestID: id})
	}
	send("started", "https://example.com/started", nil)
	send("redirect", "https://example.com/redirect", nil)
	oldHop := r.rootTab.active["redirect"]
	r.task.RecordingPaused = true
	send("paused", "https://example.com/paused", nil)
	send("redirect", "https://example.com/paused-hop", &network.Response{Status: 302})
	r.onEvent(&network.EventWebSocketCreated{RequestID: "socket", URL: "wss://example.com/paused-socket"})
	finish("started")
	r.task.RecordingPaused = false
	finish("paused")
	finish("redirect")
	send("resumed", "https://example.com/resumed", nil)
	finish("resumed")
	if len(r.requests) != 3 || r.requests[r.rootTab.active["started"]].State != "finished" ||
		r.requests[oldHop].State != "redirected" || r.requests[oldHop].StatusCode != 302 ||
		r.requests[r.rootTab.active["resumed"]].State != "finished" {
		t.Fatalf("pause lost a recorded response or admitted paused requests: %+v", r.requests)
	}
}

func TestOriginalRequestURLsOnlyInRequestRecords(t *testing.T) {
	r := newRuntime(model.ScanTask{ID: "fixture"})
	first := "https://example.test/token/abc%2Fdef?z=+&a=1&a=2&empty=&token=fixture-value"
	second := "https://example.test/next?signature=fixture-value%2Ftest"
	socket := "wss://example.test/socket?token=fixture-value"
	r.onEvent(&network.EventRequestWillBeSent{RequestID: "one", Request: &network.Request{URL: first, URLFragment: "#part", Method: "GET"}, DocumentURL: first})
	key := r.rootTab.active["one"]
	r.onEvent(&network.EventRequestWillBeSent{RequestID: "one", Request: &network.Request{URL: second, Method: "GET"}, RedirectResponse: &network.Response{Status: 302}})
	r.onEvent(&network.EventWebSocketCreated{RequestID: "ws", URL: socket})
	if r.requests[key].URL != first+"#part" || r.requests[r.rootTab.active["one"]].URL != second || r.requests[r.rootTab.active["ws"]].URL != socket {
		t.Fatal("original URL changed")
	}
	r.log("INFO", "navigation", "visit "+first)
	if strings.Contains(r.requests[key].SourcePage, "fixture-value") || strings.Contains(r.events[len(r.events)-1].Message, "fixture-value") {
		t.Fatal("request URL copied to page metadata or logs")
	}
}

func TestConcurrentTabsKeepRequestsAndFirstVisitsSeparate(t *testing.T) {
	r := newRuntime(model.ScanTask{ID: "tabs", Options: model.ScanOptions{Mode: "interactive", MaxPages: 10}})
	root := &r.rootTab
	child := &scanTab{mainFrame: "child", active: map[network.RequestID]string{}}
	// IDs are scoped to a CDP session. Complete the requests in reverse order.
	start := func(tab *scanTab, raw string, sec int64) {
		at := cdp.TimeSinceEpoch(time.Unix(sec, 0).UTC())
		r.onTabEvent(tab, &network.EventRequestWillBeSent{RequestID: "1", FrameID: tab.mainFrame, Type: network.ResourceTypeDocument,
			Request: &network.Request{Method: "GET", URL: raw}, WallTime: &at})
	}
	finish := func(tab *scanTab, status int64) {
		r.onTabEvent(tab, &network.EventResponseReceived{RequestID: "1", Response: &network.Response{Status: status}})
		r.onTabEvent(tab, &network.EventLoadingFinished{RequestID: "1"})
	}
	const base = "https://example.test/"
	const childURL = "https://other.test/sub"
	start(root, base, 10)
	start(child, childURL, 12)
	finish(child, 200)
	finish(root, 503)
	if len(r.task.Pages) != 2 || r.task.MainStatus != 200 || r.task.CurrentPage != childURL || r.task.Diagnostic != nil || r.task.Pages[1].Status != "failed" {
		t.Fatalf("cross-tab state: %+v", r.task)
	}
	if r.requests[root.active["1"]].StatusCode != 503 || r.requests[child.active["1"]].StatusCode != 200 {
		t.Fatal("response attributed to the wrong tab")
	}
	start(root, base, 16)
	start(child, base, 20)
	finish(child, 200)
	finish(root, 200)
	start(root, base, 25)
	finish(root, 500)
	entry := r.task.Pages[1]
	if entry.Visits != 2 || entry.FirstVisitedAt.Unix() != 16 || entry.Status != "failed" || len(r.task.Pages) != 2 {
		t.Fatalf("the earliest successful document must survive a failed revisit: %+v", entry)
	}
}
