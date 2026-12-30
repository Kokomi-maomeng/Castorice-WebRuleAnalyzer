package scanner

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"net/http/httptest"
	"net/netip"
	"net/url"
	"os"
	"os/exec"
	"path/filepath"
	"runtime"
	"strconv"
	"strings"
	"sync/atomic"
	"testing"
	"time"

	"github.com/castorice/Castorice-WebRuleAnalyzer/backend/internal/browser"
	"github.com/castorice/Castorice-WebRuleAnalyzer/backend/internal/model"
	"github.com/castorice/Castorice-WebRuleAnalyzer/backend/internal/security"
	"github.com/castorice/Castorice-WebRuleAnalyzer/backend/internal/storage"
	"github.com/castorice/Castorice-WebRuleAnalyzer/backend/internal/testsite"
	"github.com/chromedp/cdproto/cdp"
	cdpruntime "github.com/chromedp/cdproto/runtime"
	"github.com/chromedp/cdproto/target"
	"github.com/chromedp/chromedp"
	"github.com/chromedp/chromedp/remote"
)

func TestInteractiveNavigationTracksSPATitleAndFailedPage(t *testing.T) {
	if !browser.VisibleSupported() {
		t.Skip("interactive scan requires a graphical session")
	}
	m, base, sessions := fixtureManager(t)
	ctx, cancel := context.WithTimeout(context.Background(), 35*time.Second)
	defer cancel()
	o := options()
	o.Mode = "interactive"
	o.MaxPages = 3
	task, err := m.Start(ctx, base, o)
	if err != nil {
		t.Fatal(err)
	}
	defer m.Stop(task.ID)
	waitFor := func(ready func(model.ScanTask) bool) model.ScanTask {
		t.Helper()
		for ctx.Err() == nil {
			current, e := m.Task(task.ID)
			if e == nil && ready(current) {
				return current
			}
			time.Sleep(75 * time.Millisecond)
		}
		last, _ := m.Task(task.ID)
		t.Fatalf("timed out waiting for interactive page: %+v", last)
		return model.ScanTask{}
	}
	waitFor(func(task model.ScanTask) bool { return len(task.Pages) == 1 && task.Pages[0].Status == "visited" })
	tab := fixtureTab(t, ctx, sessions, base+"/")
	// Dispatch the real anchor action without relying on foreground window
	// placement while other graphical browser checks run.
	if err = chromedp.Do(tab, chromedp.Evaluate[chromedp.Void](`document.querySelector('a[href="/#/spa"]').click()`)); err != nil {
		t.Fatal(err)
	}
	spa := waitFor(func(task model.ScanTask) bool {
		return strings.HasSuffix(task.CurrentPage, "#/spa") && task.PageTitle == "SPA fixture route" &&
			len(task.Pages) == 2 && task.Pages[1].Status == "visited"
	})
	if !spa.Pages[1].FirstVisitRoute || spa.Pages[1].FirstVisitedAt.IsZero() {
		t.Fatal("same-document first visit time missing")
	}
	// Visit the same two routes again before the third distinct page ends the scan.
	if err = chromedp.Do(tab, chromedp.Evaluate[chromedp.Void](`history.pushState({}, "", "/"); history.pushState({}, "", "/#/spa"); history.replaceState({}, "", "/#/spa")`)); err != nil {
		t.Fatal(err)
	}
	waitFor(func(task model.ScanTask) bool {
		return len(task.Pages) == 2 && task.Pages[0].Visits == 2 && task.Pages[1].Visits == 2
	})
	if err = chromedp.Do(tab, chromedp.Navigate(base+"/error-page")); err != nil && !strings.Contains(err.Error(), "context canceled") {
		t.Log("browser may close at the page limit:", err)
	}
	finished := waitTask(t, m, task.ID)
	if !finished.Pages[1].FirstVisitedAt.Equal(spa.Pages[1].FirstVisitedAt) {
		t.Fatal("route revisit overwrote first visit")
	}
	if finished.EndReason != "page_limit" || finished.MainStatus != 503 || len(finished.Pages) != 3 ||
		finished.Pages[0].Visits != 2 || finished.Pages[1].Visits != 2 || finished.Pages[2].Visits != 0 ||
		finished.Pages[2].Status != "failed" || finished.Summary.FailedPages != 1 || finished.PageTitle == "SPA fixture route" {
		t.Fatalf("incorrect interactive coverage: %+v", finished)
	}
}

func fixtureTab(t *testing.T, ctx context.Context, sessions, address string) context.Context {
	t.Helper()
	files, err := filepath.Glob(filepath.Join(sessions, "scan-*", "DevToolsActivePort"))
	if err != nil || len(files) != 1 {
		t.Fatal("isolated profile is missing its DevTools port", err)
	}
	raw, err := os.ReadFile(files[0])
	if err != nil {
		t.Fatal(err)
	}
	port := strings.Fields(string(raw))[0]
	devTools := "http://127.0.0.1:" + port
	response, err := (&http.Client{Timeout: 3 * time.Second}).Get(devTools + "/json/list")
	if err != nil {
		t.Fatal(err)
	}
	var tabs []struct {
		ID  target.ID `json:"id"`
		URL string    `json:"url"`
	}
	err = json.NewDecoder(response.Body).Decode(&tabs)
	response.Body.Close()
	if err != nil {
		t.Fatal(err)
	}
	var id target.ID
	for _, tab := range tabs {
		if tab.URL == address {
			id = tab.ID
			break
		}
	}
	if id == "" {
		t.Fatal("could not find the controlled fixture tab")
	}
	allocator, disconnect := remote.NewAllocator(ctx, devTools)
	t.Cleanup(disconnect)
	tab, detach := chromedp.NewContext(allocator, chromedp.WithTargetID(id))
	t.Cleanup(detach)

	return tab
}

func checkFirstVisits(t *testing.T, pages []model.PageRecord, requests []model.NetworkRequest) {
	t.Helper()
	for _, p := range pages {
		if p.Visits == 0 {
			continue
		}
		if p.FirstVisitedAt.IsZero() {
			t.Errorf("first visit time missing: %+v", p)
			continue
		}
		if p.FirstVisitRoute {
			continue
		}
		var start time.Time
		for _, req := range requests {
			if req.ResourceType == "Document" && security.RedactPageURL(req.URL) == p.URL && (start.IsZero() || req.Time.Before(start)) {
				start = req.Time
			}
		}
		if !start.Equal(p.FirstVisitedAt) {
			t.Errorf("address=%s first=%s document=%s", p.URL, p.FirstVisitedAt, start)
		}
	}
}

func TestInteractiveNewTabsInBrowser(t *testing.T) {
	if !browser.VisibleSupported() {
		t.Skip("interactive scan requires a graphical session")
	}
	var hits atomic.Int32
	m, base, sessions := fixtureWithSite(t, http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "text/html; charset=utf-8")
		port := r.Host[strings.LastIndex(r.Host, ":"):]
		switch r.URL.Path {
		case "/":
			fmt.Fprintf(w, `<title>Start</title>
 <a id="new" target="_blank" rel="noopener" href="http://assets.scan.test%s/first">First</a>
 <button id="open" onclick="window.open('http://api.scan.test%s/second')">Second</button>`, port, port)
		case "/badge.svg":
			w.Header().Set("Content-Type", "image/svg+xml")
			fmt.Fprint(w, `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32"><rect width="32" height="32" fill="blue"/></svg>`)
		case "/first", "/second":
			hits.Add(1)
			fmt.Fprintf(w, `<title>%s</title><link rel="icon" href="/badge.svg"><script>fetch('/early')</script><a id="next" href="/next">Next</a>`, r.URL.Path)
		case "/next":
			fmt.Fprint(w, "<title>Next page</title>")
		case "/early":
			fmt.Fprint(w, "ok")
		default:
			http.NotFound(w, r)
		}
	}))
	ctx, cancel := context.WithTimeout(t.Context(), 30*time.Second)
	defer cancel()
	o := options()
	o.Mode = "interactive"
	o.MaxPages = 4
	task, err := m.Start(ctx, base, o)
	if err != nil {
		t.Fatal(err)
	}
	defer m.Stop(task.ID)
	wait := func(n, visits int) model.ScanTask {
		t.Helper()
		deadline := time.Now().Add(7 * time.Second)
		for {
			current, err := m.Task(task.ID)
			if err != nil {
				t.Fatal(err)
			}
			if len(current.Pages) == n && current.Pages[0].Visits == visits {
				return current
			}
			if time.Now().After(deadline) || !current.Active() {
				t.Fatalf("new documents served=%d, tracked pages=%d domains=%d visits=%+v status=%s", hits.Load(), len(current.Pages), current.DomainCount, current.Pages, current.Status)
			}
			time.Sleep(50 * time.Millisecond)
		}
	}
	initial := wait(1, 1)
	root := fixtureTab(t, ctx, sessions, base+"/")
	if err = chromedp.Do(root, chromedp.Reload()); err != nil {
		t.Fatal(err)
	}
	refreshed := wait(1, 2)
	if !initial.Pages[0].FirstVisitedAt.Equal(refreshed.Pages[0].FirstVisitedAt) {
		t.Fatal("refresh overwrote first visit")
	}
	if err = chromedp.Do(root, chromedp.WaitVisible("#new")); err != nil {
		t.Fatal(err)
	}
	click := func(selector string) chromedp.Action[chromedp.Void] {
		return chromedp.Evaluate[chromedp.Void](fmt.Sprintf("document.querySelector(%q).click()", selector), func(p *cdpruntime.EvaluateParams) { p.UserGesture = new(true) })
	}
	for i, selector := range []string{"#new", "#open"} {
		if err = chromedp.Do(root, click(selector)); err != nil {
			t.Fatal(err)
		}
		wait(i+2, 2)
	}
	current := wait(3, 2)
	for until := time.Now().Add(4 * time.Second); current.Pages[1].Favicon == 0 || current.Pages[2].Favicon == 0; {
		if !current.Active() || time.Now().After(until) {
			t.Fatalf("missing live icons for interactive tabs: %+v", current.Pages)
		}
		time.Sleep(70 * time.Millisecond)
		current = wait(3, 2)
	}
	t.Logf("new documents served=%d, recorded pages=%d domains=%d, first tab visits=%d", hits.Load(), len(current.Pages), current.DomainCount, current.Pages[0].Visits)
	if current.DomainCount != 3 || hits.Load() != 2 {
		t.Fatalf("domains=%d served=%d", current.DomainCount, hits.Load())
	}
	c := chromedp.FromContext(root)
	if _, err = cdp.Call(ctx, c.Browser, target.CloseTarget, target.CloseTargetParams{TargetID: c.Target.TargetID}); err != nil {
		t.Fatal(err)
	}
	time.Sleep(400 * time.Millisecond)
	child := fixtureTab(t, ctx, sessions, strings.Replace(base, "scan.test", "api.scan.test", 1)+"/second")
	if err = chromedp.Do(child, click("#next")); err != nil && !strings.Contains(err.Error(), "context canceled") {
		t.Fatal(err)
	}
	done := waitTask(t, m, task.ID)
	if done.EndReason != "page_limit" || done.Summary.VisitedPages != 4 || !strings.HasSuffix(done.CurrentPage, "/next") {
		t.Fatalf("closing the original tab or shared limit failed: %+v", done)
	}
	requests, _, err := m.Requests(task.ID, storage.RequestFilter{Limit: 200})
	if err != nil {
		t.Fatal(err)
	}
	checkFirstVisits(t, done.Pages, requests)
	for _, host := range []string{"assets.scan.test", "api.scan.test"} {
		counts := map[string]int{}
		for _, req := range requests {
			if req.Hostname == host && req.StatusCode == 200 {
				counts[req.ResourceType]++
			}
		}
		if counts["Fetch"] != 1 || counts["Document"] < 1 {
			t.Errorf("missing first document or immediate fetch on %s: %v", host, counts)
		}
	}
	assertClean(t, sessions)
}

func TestInteractivePageLimitInBrowser(t *testing.T) {
	if !browser.VisibleSupported() {
		t.Skip("interactive scan requires a graphical session")
	}
	// Each link loads a new document in the same tab. Keep offering links
	// beyond the configured limit to exercise navigation during shutdown.
	for _, limit := range []int{1, 20, 200} {
		t.Run(strconv.Itoa(limit), func(t *testing.T) {
			m, base, sessions := fixtureWithSite(t, http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
				n, err := strconv.Atoi(strings.TrimPrefix(r.URL.Path, "/page/"))
				if err != nil || n < 1 || n > limit+8 {
					http.NotFound(w, r)
					return
				}
				w.Header().Set("Content-Type", "text/html; charset=utf-8")
				fmt.Fprintf(w, `<title>Page %d</title><a href="/page/%d">Next</a><script>
					// A covered window can throttle a short timer to one second.
					// Queue the click after load without depending on a timer.
					if (%d < %d) window.onload = () => {
						const channel = new MessageChannel();
						channel.port1.onmessage = () => document.links[0].click();
						channel.port2.postMessage(null);
					};
				</script>`, n, n+1, n, limit+8)
			}))
			o := model.DefaultOptions()
			o.Mode, o.MaxPages = "interactive", limit
			task, err := m.Start(t.Context(), base+"/page/1", o)
			if err != nil {
				t.Fatal(err)
			}
			defer m.Stop(task.ID)
			done := waitTask(t, m, task.ID)
			t.Logf("limit=%d recorded=%d visited=%d current=%s reason=%s requests=%d", limit, len(done.Pages), done.Summary.VisitedPages, done.CurrentPage, done.EndReason, done.RequestCount)
			if done.EndReason != "page_limit" || done.Status != "completed" || len(done.Pages) != limit || done.Summary.VisitedPages != limit {
				t.Fatalf("unexpected coverage: status=%s reason=%s pages=%d", done.Status, done.EndReason, len(done.Pages))
			}
			for i, p := range done.Pages {
				if p.URL != fmt.Sprintf("%s/page/%d", base, i+1) || p.Visits != 1 || p.Status != "visited" {
					t.Fatalf("page %d: %+v", i+1, p)
				}
			}
			if done.CurrentPage != done.Pages[limit-1].URL {
				t.Errorf("current page advanced past the limit: %s", done.CurrentPage)
			}
			saved, err := m.store.Task(task.ID)
			if err != nil || len(saved.Pages) != limit {
				t.Fatal("page ledger was not persisted", err)
			}
			assertClean(t, sessions)
		})
	}
}

func fixtureManager(t *testing.T) (*Manager, string, string) {
	t.Helper()
	return fixtureWithSite(t, testsite.Handler(true))
}

func fixtureWithSite(t *testing.T, handler http.Handler) (*Manager, string, string) {
	t.Helper()
	if os.Getenv("CASTORICE_BROWSER_TEST") != "1" {
		t.Skip("设置 CASTORICE_BROWSER_TEST=1 执行真实浏览器集成测试")
	}
	if _, err := browser.Find(""); err != nil {
		t.Fatal(err)
	}
	site := httptest.NewServer(handler)
	t.Cleanup(site.Close)
	u, _ := url.Parse(site.URL)
	root := t.TempDir()
	store, err := storage.Open(filepath.Join(root, "data", "test.db"))
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { store.Close() })
	mappings := map[string]netip.Addr{}
	for _, host := range []string{"scan.test", "assets.scan.test", "api.scan.test"} {
		mappings[host+":"+u.Port()] = netip.MustParseAddr("127.0.0.1")
	}
	sessions := filepath.Join(root, "sessions")
	manager := NewManager(store, Engine{Policy: security.Policy{TestMappings: mappings}, SessionDir: sessions})
	t.Cleanup(manager.Close)
	return manager, "http://scan.test:" + u.Port(), sessions
}
func options() model.ScanOptions {
	o := model.DefaultOptions()
	o.MaxSeconds = 40
	o.ObserveSeconds = 2
	o.QuietMillis = 300
	o.IntervalMillis = 0
	o.NavigationSeconds = 5
	return o
}
func waitTask(t *testing.T, m *Manager, id string) model.ScanTask {
	t.Helper()
	const timeout = 55 * time.Second
	deadline := time.Now().Add(timeout)
	for time.Now().Before(deadline) {
		task, err := m.Task(id)
		if err != nil {
			t.Fatal(err)
		}
		if !task.Active() { // wait for the final transaction and slot release, too
			m.mu.Lock()
			r := m.active
			m.mu.Unlock()
			if r == nil {
				return task
			}
		}
		time.Sleep(50 * time.Millisecond)
	}
	task, err := m.Task(id)
	t.Fatalf("任务未结束 after %s: status=%s pages=%d requests=%d err=%v", timeout, task.Status, len(task.Pages), task.RequestCount, err)
	return model.ScanTask{}
}
func assertClean(t *testing.T, sessions string) {
	t.Helper()
	entries, err := os.ReadDir(sessions)
	if err != nil {
		t.Fatal(err)
	}
	if len(entries) != 0 {
		t.Fatalf("Profile 未清理: %v", entries)
	}
}

func TestBrowserCaptureExploreAndHistory(t *testing.T) {
	m, base, sessions := fixtureManager(t)
	o := options()
	o.Mode = "explore"
	o.MaxPages = 6
	task, err := m.Start(context.Background(), base, o)
	if err != nil {
		t.Fatal(err)
	}
	finished := waitTask(t, m, task.ID)
	if finished.Status != "completed" {
		t.Fatalf("task failed: %+v", finished)
	}
	domains, err := m.Domains(task.ID)
	if err != nil {
		t.Fatal(err)
	}
	if len(domains) != 3 || finished.DomainCount != 3 {
		t.Fatalf("expected three observed domains, got %+v", domains)
	}
	requests, total, err := m.Requests(task.ID, storage.RequestFilter{Limit: 200})
	if err != nil || total < 15 {
		t.Fatalf("requests=%d err=%v", total, err)
	}
	checkFirstVisits(t, finished.Pages, requests)
	types := map[string]bool{}
	hasFullURL := false
	hasRedirect, hasFail, hasLate, hasWS, hasStatus := false, false, false, false, false
	ids := map[string]bool{}
	for _, r := range requests {
		if ids[r.ID] {
			t.Fatal("redirect ID duplicated")
		}
		ids[r.ID] = true
		types[r.ResourceType] = true
		hasRedirect = hasRedirect || r.StatusCode == 302
		hasFail = hasFail || r.State == "failed"
		hasLate = hasLate || strings.Contains(r.URL, "/api/late")
		hasWS = hasWS || r.ResourceType == "WebSocket" && r.StatusCode == 101
		hasStatus = hasStatus || r.StatusCode == 503
		hasFullURL = hasFullURL || strings.HasSuffix(r.URL, "/api/data?token=fixture-secret")
		if strings.Contains(r.URL, "/logout") || strings.Contains(r.URL, "/delete") {
			t.Fatal("unsafe link visited")
		}
	}
	if !hasFullURL {
		t.Error("full fixture request URL missing from saved requests")
	}
	for _, typ := range []string{"Document", "Script", "Stylesheet", "Image", "Font", "Fetch", "WebSocket"} {
		if !types[typ] {
			t.Errorf("missing resource %s", typ)
		}
	}
	if !hasRedirect || !hasFail || !hasLate || !hasWS || !hasStatus {
		t.Fatalf("redirect=%v failure=%v late=%v websocket101=%v 503=%v", hasRedirect, hasFail, hasLate, hasWS, hasStatus)
	}
	visited, unvisited := 0, 0
	hasSPA := false
	for _, page := range finished.Pages {
		if (page.Status == "visited" && page.Visits != 1) || (page.Status != "visited" && page.Visits != 0) {
			t.Fatalf("unexpected automatic page count: %+v", page)
		}
		hasSPA = hasSPA || strings.Contains(page.URL, "#/spa")
		if page.Status == "visited" {
			visited++
		} else {
			unvisited++
		}
	}
	if visited < 3 || unvisited == 0 {
		t.Fatal("coverage ledger missing", finished.Pages)
	}
	if !hasSPA {
		t.Fatal("SPA hash route absent from page ledger", finished.Pages)
	}
	saved, err := m.store.Task(task.ID)
	if err != nil || saved.RequestCount != finished.RequestCount {
		t.Fatal("history not persisted", err)
	}
	assertClean(t, sessions)
}

func TestBrowserCancelTimeoutConcurrencyAndRecovery(t *testing.T) {
	m, base, sessions := fixtureManager(t)
	t.Run("cancel-and-next", func(t *testing.T) {
		o := options()
		o.Mode = "interactive"
		o.Visible = false
		task, err := m.Start(context.Background(), base, o)
		if err != nil {
			t.Fatal(err)
		}
		if _, err = m.Start(context.Background(), base, o); !errors.Is(err, ErrBusy) {
			t.Fatal("concurrent task allowed", err)
		}
		time.Sleep(1200 * time.Millisecond)
		if err = m.Stop(task.ID); err != nil {
			t.Fatal(err)
		}
		done := waitTask(t, m, task.ID)
		if done.Status != "cancelled" || done.EndReason != "user_stopped" {
			t.Fatal(done)
		}
		assertClean(t, sessions)
		next, err := m.Start(context.Background(), base, options())
		if err != nil {
			t.Fatal("slot not released", err)
		}
		if done = waitTask(t, m, next.ID); done.Status != "completed" {
			t.Fatal(done)
		}
		assertClean(t, sessions)
	})
	t.Run("timeout", func(t *testing.T) {
		o := options()
		o.MaxSeconds = 2
		task, err := m.Start(context.Background(), base+"/hang", o)
		if err != nil {
			t.Fatal(err)
		}
		done := waitTask(t, m, task.ID)
		if done.Status != "timed_out" || done.EndReason != "time_limit" {
			t.Fatal(done)
		}
		assertClean(t, sessions)
	})
	t.Run("navigation-error", func(t *testing.T) {
		o := options()
		o.NavigationSeconds = 1
		task, err := m.Start(context.Background(), base+"/hang", o)
		if err != nil {
			t.Fatal(err)
		}
		done := waitTask(t, m, task.ID)
		if done.Status != "failed" {
			t.Fatal(done)
		}
		assertClean(t, sessions)
	})
	t.Run("private-redirect", func(t *testing.T) {
		task, err := m.Start(context.Background(), base+"/redirect-private", options())
		if err != nil {
			t.Fatal(err)
		}
		done := waitTask(t, m, task.ID)
		if done.Status != "failed" {
			t.Fatal("private redirect not failed", done)
		}
		events, _ := m.Events(task.ID, 0)
		guarded := false
		for _, e := range events {
			if e.Kind == "network_guard" && strings.Contains(e.Message, "已阻止") {
				guarded = true
			}
		}
		if !guarded {
			t.Fatal("no guard event for private redirect")
		}
		assertClean(t, sessions)
	})
}

func TestBrowserUnexpectedExit(t *testing.T) {
	m, base, sessions := fixtureManager(t)
	o := options()
	o.ObserveSeconds = 30
	o.QuietMillis = 30000
	task, err := m.Start(context.Background(), base, o)
	if err != nil {
		t.Fatal(err)
	}
	deadline := time.Now().Add(15 * time.Second)
	for time.Now().Before(deadline) {
		current, _ := m.Task(task.ID)
		if current.Status == "running" {
			break
		}
		time.Sleep(50 * time.Millisecond)
	}
	// Kill only the process whose command line points into this test's unique
	// Profile directory. User browsers are outside this exact test directory.
	if runtime.GOOS == "windows" {
		escaped := strings.ReplaceAll(sessions, "'", "''")
		script := `$p = Get-CimInstance Win32_Process | Where-Object { ($_.Name -eq 'chrome.exe' -or $_.Name -eq 'msedge.exe') -and $_.CommandLine -and $_.CommandLine.Contains('` + escaped + `') -and $_.CommandLine.Contains('--remote-debugging-port=0') }; if (-not $p) { exit 2 }; $p | ForEach-Object { Stop-Process -Id $_.ProcessId -Force }`
		if output, err := exec.Command("powershell.exe", "-NoProfile", "-NonInteractive", "-Command", script).CombinedOutput(); err != nil {
			t.Fatalf("test process kill: %s %v", output, err)
		}
	} else {
		t.Skip("进程异常退出模拟脚本仅在 Windows 验证；取消/超时跨平台测试仍可执行")
	}
	done := waitTask(t, m, task.ID)
	if done.Status != "failed" {
		t.Fatal("unexpected exit should fail", done)
	}
	assertClean(t, sessions)
}

func TestBrowserExplorationLimits(t *testing.T) {
	m, base, sessions := fixtureManager(t)
	o := options()
	o.Mode = "explore"
	o.MaxPages = 2
	task, err := m.Start(context.Background(), base, o)
	if err != nil {
		t.Fatal(err)
	}
	finished := waitTask(t, m, task.ID)
	if finished.Status != "completed" || finished.EndReason != "page_limit" {
		t.Fatal(finished)
	}
	pending := 0
	for _, p := range finished.Pages {
		if p.Status == "pending" {
			pending++
		}
	}
	if pending == 0 {
		t.Fatal("unvisited queue not recorded")
	}
	assertClean(t, sessions)
	o.MaxPages = 20
	o.MaxDepth = 0
	task, err = m.Start(context.Background(), base, o)
	if err != nil {
		t.Fatal(err)
	}
	finished = waitTask(t, m, task.ID)
	visited := 0
	pending = 0
	for _, p := range finished.Pages {
		if p.Status == "visited" {
			visited++
		}
		if p.Status == "pending" {
			pending++
		}
	}
	if visited != 1 || pending == 0 {
		t.Fatal("depth limit not respected", finished.Pages)
	}
	assertClean(t, sessions)
}

func TestBrowserHTTPDiagnosticsAndLoadedDocumentTimeout(t *testing.T) {
	m, base, _ := fixtureManager(t)
	for _, tc := range []struct {
		path   string
		status int
		code   string
	}{{"/bad", 503, "http_503"}, {"/missing", 404, "http_404"}, {"/hang", 0, "navigation_timeout"}} {
		t.Run(tc.code, func(t *testing.T) {
			o := options()
			o.NavigationSeconds = 1
			task, err := m.Start(context.Background(), base+tc.path, o)
			if err != nil {
				t.Fatal(err)
			}
			done := waitTask(t, m, task.ID)
			if done.Status != "failed" || done.MainStatus != tc.status || done.Diagnostic == nil || done.Diagnostic.Code != tc.code {
				t.Fatalf("incorrect page evidence: %+v", done)
			}
			if tc.status == 0 {
				timeout, n, err := m.Requests(task.ID, storage.RequestFilter{Status: "timed_out"})
				if err != nil || n != 1 || timeout[0].ResourceType != "Document" || done.Summary.VisitedPages != 0 || done.Summary.FailedPages != 1 {
					t.Fatalf("wrong timeout: %+v %+v %v", done.Summary, timeout, err)
				}
			}
		})
	}
}

func TestBrowserResourceTimeoutKeepsDocument(t *testing.T) {
	m, base, _ := fixtureManager(t)
	o := options()
	o.NavigationSeconds, o.ObserveSeconds = 1, 1
	task, err := m.Start(t.Context(), base+"/resource-hang", o)
	if err != nil {
		t.Fatal(err)
	}
	done := waitTask(t, m, task.ID)
	if done.Status != "completed" || done.Diagnostic != nil || done.MainStatus != 200 || done.PageTitle != "Main document loaded" ||
		done.Summary.VisitedPages != 1 || done.Summary.FailedPages != 0 || done.Summary.ConnectionFailed != 1 || done.Summary.TimedOut != 1 ||
		len(done.Pages) != 1 || done.Pages[0].Visits != 1 || done.Pages[0].ObservationEnd == "" || !strings.Contains(done.Pages[0].Reason, "1 个资源超时") {
		t.Fatalf("page result: %+v summary: %+v", done, done.Summary)
	}
	for _, filter := range []string{"failed", "timed_out"} {
		items, n, err := m.store.Requests(task.ID, storage.RequestFilter{Status: filter})
		if err != nil || n != 1 || items[0].State != "timed_out" || items[0].ResourceType != "Image" || items[0].StatusCode != 0 || items[0].DurationMS == nil || !strings.Contains(items[0].Failure, "时限") {
			t.Fatalf("saved %s: %+v %v", filter, items, err)
		}
	}
	doc, n, err := m.store.Requests(task.ID, storage.RequestFilter{Type: "Document"})
	if err != nil || n != 1 || doc[0].State != "finished" || !doc[0].Time.Equal(done.Pages[0].FirstVisitedAt) {
		t.Fatal("document timestamp lost", doc, err)
	}
}

func TestBrowserIncompleteDocumentAfterHeaders(t *testing.T) {
	m, base, _ := fixtureWithSite(t, http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "text/html")
		fmt.Fprint(w, "<title>Partial</title>"+strings.Repeat(" ", 8192))
		w.(http.Flusher).Flush()
		<-r.Context().Done()
	}))
	o := options()
	o.NavigationSeconds = 1
	task, err := m.Start(t.Context(), base, o)
	if err != nil {
		t.Fatal(err)
	}
	done := waitTask(t, m, task.ID)
	rows, n, err := m.Requests(task.ID, storage.RequestFilter{Status: "timed_out"})
	if err != nil || done.Status != "failed" || done.MainStatus != 200 || done.Summary.VisitedPages != 0 || done.Summary.FailedPages != 1 ||
		n != 1 || rows[0].StatusCode != 200 || rows[0].ResourceType != "Document" || done.Diagnostic == nil || done.Diagnostic.Code != "navigation_timeout" {
		t.Fatalf("headers alone counted as visit: %+v rows=%+v %v", done, rows, err)
	}
}

func TestBrowserExploreIntervalOnlyBetweenPages(t *testing.T) {
	m, base, _ := fixtureWithSite(t, http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		switch r.URL.Path {
		case "/two":
			fmt.Fprint(w, `<a href="/last">Next</a><img src="/slow"><script>fetch('/stream')</script>`)
		case "/slow", "/stream":
			<-r.Context().Done()
		default:
			fmt.Fprint(w, "<title>Last</title>No links")
		}
	}))
	for _, tc := range []struct {
		name, path, reason       string
		limit, interval, visited int
	}{
		{"no-links", "/last", "completed", 2, 12000, 1},
		{"limit", "/two", "page_limit", 1, 12000, 1},
		{"two-pages", "/two", "completed", 2, 400, 2},
	} {
		t.Run(tc.name, func(t *testing.T) {
			o := options()
			o.Mode = "explore"
			o.MaxPages, o.IntervalMillis = tc.limit, tc.interval
			o.MaxSeconds, o.ObserveSeconds, o.NavigationSeconds = 10, 1, 1
			task, err := m.Start(t.Context(), base+tc.path, o)
			if err != nil {
				t.Fatal(err)
			}
			done := waitTask(t, m, task.ID)
			if done.Status != "completed" || done.EndReason != tc.reason || done.Summary.VisitedPages != tc.visited {
				t.Fatalf("%+v", done)
			}
			if tc.path == "/two" {
				rows, n, err := m.Requests(task.ID, storage.RequestFilter{Status: "timed_out"})
				if err != nil || n != 1 || rows[0].ResourceType != "Image" {
					t.Fatal("fetch or other request counted as page resource", rows, err)
				}
			}
			if tc.visited == 2 && done.Pages[1].FirstVisitedAt.Sub(done.Pages[0].FirstVisitedAt) < 2300*time.Millisecond {
				t.Fatal("the interval between actual navigations was skipped")
			}
		})
	}
}
