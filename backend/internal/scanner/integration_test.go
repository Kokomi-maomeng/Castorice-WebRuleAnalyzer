package scanner

import (
	"context"
	"encoding/json"
	"errors"
	"net/http"
	"net/http/httptest"
	"net/netip"
	"net/url"
	"os"
	"os/exec"
	"path/filepath"
	"runtime"
	"strings"
	"testing"
	"time"

	"github.com/castorice/Castorice-WebRuleAnalyzer/backend/internal/browser"
	"github.com/castorice/Castorice-WebRuleAnalyzer/backend/internal/model"
	"github.com/castorice/Castorice-WebRuleAnalyzer/backend/internal/security"
	"github.com/castorice/Castorice-WebRuleAnalyzer/backend/internal/storage"
	"github.com/castorice/Castorice-WebRuleAnalyzer/backend/internal/testsite"
	"github.com/chromedp/cdproto/target"
	"github.com/chromedp/chromedp"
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
		if tab.URL == base+"/" {
			id = tab.ID
			break
		}
	}
	if id == "" {
		t.Fatal("could not find the controlled fixture tab")
	}
	allocator, disconnect := chromedp.NewRemoteAllocator(ctx, devTools)
	defer disconnect()
	tab, detach := chromedp.NewContext(allocator, chromedp.WithTargetID(id))
	defer detach()
	// Dispatch the real anchor action without relying on foreground window
	// placement while other graphical browser checks run.
	if err = chromedp.Run(tab, chromedp.Evaluate(`document.querySelector('a[href="/#/spa"]').click()`, nil)); err != nil {
		t.Fatal(err)
	}
	waitFor(func(task model.ScanTask) bool {
		return strings.HasSuffix(task.CurrentPage, "#/spa") && task.PageTitle == "SPA fixture route" &&
			len(task.Pages) == 2 && task.Pages[1].Status == "visited"
	})
	// Visit the same two routes again before the third distinct page ends the scan.
	if err = chromedp.Run(tab, chromedp.Evaluate(`history.pushState({}, "", "/"); history.pushState({}, "", "/#/spa"); history.replaceState({}, "", "/#/spa")`, nil)); err != nil {
		t.Fatal(err)
	}
	waitFor(func(task model.ScanTask) bool {
		return len(task.Pages) == 2 && task.Pages[0].Visits == 2 && task.Pages[1].Visits == 2
	})
	if err = chromedp.Run(tab, chromedp.Navigate(base+"/error-page")); err != nil && !strings.Contains(err.Error(), "context canceled") {
		t.Log("browser may close at the page limit:", err)
	}
	finished := waitTask(t, m, task.ID)
	if finished.EndReason != "page_limit" || finished.MainStatus != 503 || len(finished.Pages) != 3 ||
		finished.Pages[0].Visits != 2 || finished.Pages[1].Visits != 2 || finished.Pages[2].Visits != 0 ||
		finished.Pages[2].Status != "failed" || finished.Summary.FailedPages != 1 || finished.PageTitle == "SPA fixture route" {
		t.Fatalf("incorrect interactive coverage: %+v", finished)
	}
}

func fixtureManager(t *testing.T) (*Manager, string, string) {
	t.Helper()
	if os.Getenv("CASTORICE_BROWSER_TEST") != "1" {
		t.Skip("设置 CASTORICE_BROWSER_TEST=1 执行真实浏览器集成测试")
	}
	if _, err := browser.Find(""); err != nil {
		t.Fatal(err)
	}
	site := httptest.NewServer(testsite.Handler(true))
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
	deadline := time.Now().Add(55 * time.Second)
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
	t.Fatal("任务未结束")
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
	}{{"/bad", 503, "http_503"}, {"/missing", 404, "http_404"}, {"/resource-hang", 200, "navigation_timeout"}} {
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
			if tc.status == 200 && done.PageTitle != "Main document loaded" {
				t.Fatalf("title from loaded document was lost: %+v", done)
			}
		})
	}
}
