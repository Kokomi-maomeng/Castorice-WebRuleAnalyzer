package api

import (
	"bufio"
	"context"
	"encoding/json"
	"io"
	"net/http"
	"net/http/httptest"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"github.com/castorice/Castorice-WebRuleAnalyzer/backend/internal/model"
	"github.com/castorice/Castorice-WebRuleAnalyzer/backend/internal/rules"
	"github.com/castorice/Castorice-WebRuleAnalyzer/backend/internal/scanner"
	"github.com/castorice/Castorice-WebRuleAnalyzer/backend/internal/storage"
)

func testAPI(t *testing.T) (*Server, *httptest.Server) {
	t.Helper()
	store, err := storage.Open(filepath.Join(t.TempDir(), "data", "api.db"))
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { store.Close() })
	ruleManager, err := rules.NewManager(store)
	if err != nil {
		t.Fatal(err)
	}
	scanManager := scanner.NewManager(store, scanner.Engine{SessionDir: filepath.Join(t.TempDir(), "sessions")})
	t.Cleanup(scanManager.Close)
	s, err := New(store, scanManager, ruleManager, "http://127.0.0.1", "")
	if err != nil {
		t.Fatal(err)
	}
	server := httptest.NewUnstartedServer(s.Handler())
	s.BaseURL = "http://" + server.Listener.Addr().String()
	server.Start()
	t.Cleanup(server.Close)
	return s, server
}
func request(t *testing.T, s *Server, method, path, body string, token bool) *http.Response {
	t.Helper()
	req, err := http.NewRequest(method, s.BaseURL+path, strings.NewReader(body))
	if err != nil {
		t.Fatal(err)
	}
	if token {
		req.Header.Set("X-Castorice-Token", s.Token)
	}
	resp, err := http.DefaultClient.Do(req)
	if err != nil {
		t.Fatal(err)
	}
	return resp
}
func TestScanModePreference(t *testing.T) {
	s, _ := testAPI(t)
	want := model.DefaultSettings()
	check := func(mode string) {
		t.Helper()
		want.Scan.Mode = mode
		if got, err := s.Store.Settings(); err != nil || got != want {
			t.Fatalf("got %+v (%v), want %+v", got, err, want)
		}
	}
	put := func(body string, token bool, status int) {
		t.Helper()
		resp := request(t, s, "PUT", "/api/settings/scan-mode", body, token)
		defer resp.Body.Close()
		if resp.StatusCode != status {
			t.Fatalf("%s: got %d, want %d", body, resp.StatusCode, status)
		}
	}
	check("quick")
	put(`{"mode":"explore"}`, true, 200)
	check("explore")
	want.ThemeColor, want.Scan.MaxSeconds, want.Scan.Visible = "teal", 45, true
	if err := s.Store.SaveSettings(want); err != nil {
		t.Fatal(err)
	}
	put(`{"mode":"interactive"}`, true, 200)
	check("interactive")
	put(`{"mode":"quick"}`, false, 403)
	put(`{"mode":"other"}`, true, 400)
	put(`{}`, true, 400)
	put(`{"mode":"quick","visible":false}`, true, 400)
	check("interactive")
	put(`{"mode":"quick"}`, true, 200)
	check("quick")
}

func TestSettingsLanguage(t *testing.T) {
	s, _ := testAPI(t)
	if _, err := s.Store.DB.Exec(`INSERT INTO kv VALUES('settings','{"theme":"dark","policy":"OLD"}')`); err != nil {
		t.Fatal(err)
	}
	old, err := s.Store.Settings()
	if err != nil || old.Language != "system" {
		t.Fatal(old, err)
	}
	put := func(body string, status int, want string) {
		t.Helper()
		resp := request(t, s, "PUT", "/api/settings", body, true)
		defer resp.Body.Close()
		saved, err := s.Store.Settings()
		if err != nil || resp.StatusCode != status || saved.Language != want || saved.Policy != "OLD" {
			t.Fatal(resp.StatusCode, saved, err)
		}
	}
	b, _ := json.Marshal(old)
	for _, lang := range []string{"en", "zh-CN", "system"} {
		body := strings.Replace(string(b), `"language":"system"`, `"language":"`+lang+`"`, 1)
		put(body, 200, lang)
		put(strings.Replace(string(b), `"language":"system",`, "", 1), 200, lang)
		put(strings.Replace(string(b), `"language":"system"`, `"language":"invalid"`, 1), 400, lang)
	}
}

func TestSettingsThemeColor(t *testing.T) {
	s, _ := testAPI(t)
	// A database and a client from before theme_color must both keep working.
	if _, err := s.Store.DB.Exec(`INSERT INTO kv VALUES('settings', '{"theme":"dark","policy":"OLD"}')`); err != nil {
		t.Fatal(err)
	}
	check := func(mode, color string) {
		t.Helper()
		stored, err := s.Store.Settings()
		if err != nil || stored.Theme != mode || stored.ThemeColor != color || stored.Policy != "OLD" {
			t.Fatal(stored, err)
		}
	}
	put := func(path, body string, status int) {
		t.Helper()
		resp := request(t, s, "PUT", path, body, true)
		defer resp.Body.Close()
		if resp.StatusCode != status {
			t.Fatalf("%s: got %d, want %d", path, resp.StatusCode, status)
		}
	}
	check("dark", "violet")
	settings := model.DefaultSettings()
	settings.Policy = "OLD"
	settings.ThemeColor = "teal"
	b, err := json.Marshal(settings)
	if err != nil {
		t.Fatal(err)
	}
	body := string(b)
	put("/api/settings", body, 200)
	check("light", "teal")
	put("/api/settings", strings.Replace(body, `"theme_color":"teal",`, "", 1), 200)
	check("light", "teal")
	put("/api/settings/theme", `{"theme":"system"}`, 200)
	put("/api/settings", strings.Replace(body, "teal", "unknown", 1), 400)
	check("system", "teal")
}

func TestLocalAPISecurityAndValidation(t *testing.T) {
	s, _ := testAPI(t)
	resp := request(t, s, "GET", "/api/health", "", false)
	defer resp.Body.Close()
	if resp.StatusCode != 200 {
		t.Fatal(resp.StatusCode)
	}
	for _, token := range []bool{false, true} {
		resp := request(t, s, "PUT", "/api/settings", `{}`, token)
		resp.Body.Close()
		want := 403
		if token {
			want = 400
		}
		if resp.StatusCode != want {
			t.Fatal("settings validation/token", resp.StatusCode, want)
		}
	}
	req, _ := http.NewRequest("GET", s.BaseURL+"/api/session", nil)
	req.Header.Set("Origin", "https://evil.example")
	resp, err := http.DefaultClient.Do(req)
	if err != nil {
		t.Fatal(err)
	}
	resp.Body.Close()
	if resp.StatusCode != 403 {
		t.Fatal("cross origin accepted")
	}
	req, _ = http.NewRequest("GET", s.BaseURL+"/api/health", nil)
	req.Host = "rebound.evil:19110"
	resp, err = http.DefaultClient.Do(req)
	if err != nil {
		t.Fatal(err)
	}
	resp.Body.Close()
	if resp.StatusCode != 403 {
		t.Fatal("rebound Host accepted")
	}
	req, _ = http.NewRequest("GET", s.BaseURL+"/api/session", nil)
	req.Header.Set("Sec-Fetch-Site", "cross-site")
	resp, err = http.DefaultClient.Do(req)
	if err != nil {
		t.Fatal(err)
	}
	resp.Body.Close()
	if resp.StatusCode != 403 {
		t.Fatal("cross site without Origin accepted")
	}
	resp = request(t, s, "POST", "/api/scans", `{"url":"http://127.0.0.1:80"}`, true)
	resp.Body.Close()
	if resp.StatusCode != 400 {
		t.Fatal("private scan accepted")
	}
	resp = request(t, s, "POST", "/api/scans", `{"url":"example.com","unknown":1}`, true)
	resp.Body.Close()
	if resp.StatusCode != 400 {
		t.Fatal("unknown JSON key accepted")
	}
}
func TestInteractiveScanTargetPreparation(t *testing.T) {
	s, _ := testAPI(t)
	for _, tc := range []struct {
		path, input, contains string
		token                 bool
		status                int
	}{
		{"/api/scans/target", "https://example.com/", "", false, 403},
		{"/api/scans/target", "http://https://example.com/path?sample=discarded#tail", `"url":"https://example.com/"`, true, 200},
		{"/api/scans/target", "hostname", "域名后缀", true, 400},
		{"/api/scans/target", "example.zzzzzz", "顶级域名", true, 400},
		{"/api/scans/target", "http://127.0.0.1/", "公网", true, 400},
		{"/api/scans", "example。com", "英文点", true, 400},
		{"/api/network/diagnose", "example.zzzzzz", "顶级域名", true, 400},
	} {
		t.Run(tc.path+"/"+tc.input, func(t *testing.T) {
			body, err := json.Marshal(map[string]any{"url": tc.input, "root_only": true})
			if err != nil {
				t.Fatal(err)
			}
			if tc.path == "/api/scans/target" {
				body, _ = json.Marshal(map[string]any{"url": tc.input})
			}
			response := request(t, s, "POST", tc.path, string(body), tc.token)
			defer response.Body.Close()
			result, err := io.ReadAll(response.Body)
			if err != nil || response.StatusCode != tc.status ||
				!strings.Contains(string(result), tc.contains) || strings.Contains(string(result), "discarded") {
				t.Fatalf("%d: %s (%v)", response.StatusCode, result, err)
			}
		})
	}
}

func TestAPIHistoryExportAndSSE(t *testing.T) {
	s, _ := testAPI(t)
	task := model.ScanTask{ID: "history", TargetURL: "https://example.com/", Status: "completed", Options: model.DefaultOptions(), StartedAt: time.Now().UTC(), DomainCount: 1, RequestCount: 1, Pages: []model.PageRecord{}}
	if err := s.Store.Save(task, nil, []model.DomainRecord{{Hostname: "example.com", Kind: "domain", RequestCount: 1}}, []model.Event{{ID: 1, TaskID: task.ID, Kind: "ended", Message: "fixture ended"}}); err != nil {
		t.Fatal(err)
	}
	resp := request(t, s, "POST", "/api/export", `{"task_id":"history","mode":"observed","format":"provider","policy":"dibao","filename":"中文"}`, true)
	defer resp.Body.Close()
	b, _ := io.ReadAll(resp.Body)
	var out struct {
		Data model.ExportResult `json:"data"`
	}
	if json.Unmarshal(b, &out) != nil || resp.StatusCode != 200 || out.Data.FinalRules != 1 || strings.Contains(out.Data.Content, "dibao") {
		t.Fatal("provider export", resp.StatusCode, string(b))
	}
	resp = request(t, s, "POST", "/api/export", `{"task_id":"history","mode":"merged","format":"clash","policy":"dibao"}`, true)
	resp.Body.Close()
	if resp.StatusCode != 400 {
		t.Fatal("silent no-category merge")
	}
	ctx, cancel := context.WithTimeout(context.Background(), 3*time.Second)
	defer cancel()
	req, _ := http.NewRequestWithContext(ctx, "GET", s.BaseURL+"/api/scans/history/events", nil)
	resp, err := http.DefaultClient.Do(req)
	if err != nil {
		t.Fatal(err)
	}
	defer resp.Body.Close()
	reader := bufio.NewReader(resp.Body)
	found := false
	for i := 0; i < 6; i++ {
		line, err := reader.ReadString('\n')
		if err != nil {
			t.Fatal(err)
		}
		if strings.HasPrefix(line, "data:") {
			found = strings.Contains(line, `"id":"history"`)
			break
		}
	}
	if !found {
		t.Fatal("SSE not task-scoped")
	}
}

func TestLargeExportExclusionsKeepStrictBoundedJSON(t *testing.T) {
	s, _ := testAPI(t)
	task := model.ScanTask{ID: "large-export", TargetURL: "https://example.com/", Status: "completed", Options: model.DefaultOptions(), StartedAt: time.Now().UTC()}
	if err := s.Store.Save(task, nil, []model.DomainRecord{{Hostname: "example.com", Kind: "domain"}}, nil); err != nil {
		t.Fatal(err)
	}
	keys := make([]string, 60000)
	for i := range keys {
		keys[i] = "DOMAIN-SUFFIX,excluded-name.example.net"
	}
	body, err := json.Marshal(model.ExportJob{TaskID: task.ID, Mode: "observed", Format: "provider", Excluded: keys})
	if err != nil || len(body) <= 2<<20 {
		t.Fatal("fixture does not exercise large request", err)
	}
	resp := request(t, s, "POST", "/api/export", string(body), true)
	resp.Body.Close()
	if resp.StatusCode != 200 {
		t.Fatal("large exclusion list rejected", resp.StatusCode)
	}
	resp = request(t, s, "POST", "/api/export", string(body)+`{}`, true)
	resp.Body.Close()
	if resp.StatusCode != 400 {
		t.Fatal("multiple objects accepted")
	}
}

func TestTopLevelGUIFromOtherSiteAllowedButAPIRemainsDenied(t *testing.T) {
	s, _ := testAPI(t)
	for _, path := range []string{"/", "/api/session"} {
		req, _ := http.NewRequest("GET", s.BaseURL+path, nil)
		req.Header.Set("Sec-Fetch-Mode", "navigate")
		req.Header.Set("Sec-Fetch-Site", "cross-site")
		resp, err := http.DefaultClient.Do(req)
		if err != nil {
			t.Fatal(err)
		}
		resp.Body.Close()
		if path == "/" && resp.StatusCode == 403 {
			t.Fatal("legitimate GUI navigation blocked")
		}
		if path != "/" && resp.StatusCode != 403 {
			t.Fatal("cross-site API navigation allowed")
		}
	}
}

func TestRulePanelPreference(t *testing.T) {
	s, _ := testAPI(t)
	const endpoint = "/api/settings/rule-panel"
	check := func(body string, token bool, status int, collapsed bool) {
		t.Helper()
		resp := request(t, s, "PUT", endpoint, body, token)
		defer resp.Body.Close()
		settings, err := s.Store.Settings()
		if err != nil || resp.StatusCode != status || settings.RulePanelCollapsed != collapsed || settings.Scan.Mode != "quick" {
			t.Fatalf("body %q: status %d settings %+v err %v", body, resp.StatusCode, settings, err)
		}
	}
	check(`{"collapsed":true}`, false, 403, false)
	check(`{"collapsed":true}`, true, 200, true)
	check(`{}`, true, 400, true)
	check(`{"collapsed":"false"}`, true, 400, true)
	check(`{"collapsed":null}`, true, 400, true)
	stale := model.DefaultSettings()
	stale.Theme = "dark"
	data, _ := json.Marshal(stale)
	resp := request(t, s, "PUT", "/api/settings", string(data), true)
	resp.Body.Close()
	settings, err := s.Store.Settings()
	if resp.StatusCode != 200 || err != nil || !settings.RulePanelCollapsed || settings.Theme != "dark" {
		t.Fatal(resp.StatusCode, settings, err)
	}
	check(`{"collapsed":false}`, true, 200, false)
}

func TestDeleteSingleRuleSource(t *testing.T) {
	s, _ := testAPI(t)
	for _, item := range s.Rules.Sources() {
		item.Version, item.Status, item.CategoryCount, item.LoadedCount = "test", "ready", 1, 1
		category := model.RuleCategory{ID: item.ID + ":example", Source: item.ID, Name: "example", Version: item.Version, Loaded: true, Raw: "example.test"}
		if err := s.Store.SaveSource(item, []model.RuleCategory{category}, true); err != nil {
			t.Fatal(err)
		}
	}
	reopen := func() *rules.Manager {
		t.Helper()
		manager, err := rules.NewManager(s.Store)
		if err != nil {
			t.Fatal(err)
		}
		return manager
	}
	s.Rules = reopen()
	remove := func(id string, token bool, status int) {
		t.Helper()
		resp := request(t, s, "DELETE", "/api/rules/sources/"+id, "", token)
		defer resp.Body.Close()
		if resp.StatusCode != status {
			t.Fatal(id, resp.StatusCode)
		}
	}
	remove("v2fly", false, 403)
	remove("unknown", true, 400)
	if len(reopen().Categories()) != 3 {
		t.Fatal("unrelated data changed")
	}
	remove("v2fly", true, 200)
	for _, manager := range []*rules.Manager{s.Rules, reopen()} {
		for _, source := range manager.Sources() {
			_, present := manager.Category(source.ID + ":example")
			if source.ID == "v2fly" {
				if present || source.Version != "" || source.CategoryCount != 0 {
					t.Fatal(source)
				}
			} else if !present || source.Version != "test" || source.CategoryCount != 1 {
				t.Fatal(source)
			}
		}
	}
}

func TestSettingsConcurrentFormAndPanel(t *testing.T) {
	s, _ := testAPI(t)
	get := func() settingsForm {
		r := request(t, s, "GET", "/api/settings", "", false)
		defer r.Body.Close()
		var reply struct{ Data settingsForm }
		if err := json.NewDecoder(r.Body).Decode(&reply); err != nil || reply.Data.Revision == "" {
			t.Fatal(err)
		}
		return reply.Data
	}
	put := func(form settingsForm, want int) {
		b, _ := json.Marshal(form)
		r := request(t, s, "PUT", "/api/settings", string(b), true)
		defer r.Body.Close()
		if r.StatusCode != want {
			t.Fatalf("status %d, want %d", r.StatusCode, want)
		}
	}
	a := get()
	if err := s.Store.SaveScanMode("explore"); err != nil {
		t.Fatal(err)
	}
	a.Theme = "dark"
	put(a, 409)
	a.Revision = ""
	put(a, 409)
	latest := get()
	if latest.Scan.Mode != "explore" || latest.Theme != "light" {
		t.Fatal(latest)
	}
	if err := s.Store.SaveRulePanel(true); err != nil {
		t.Fatal(err)
	}
	latest.Theme = a.Theme
	put(latest, 200)
	if got := get(); !got.RulePanelCollapsed || got.Scan.Mode != "explore" || got.Theme != "dark" {
		t.Fatal(got)
	}
	if _, ok, err := s.Store.SaveSettingsIfCurrent(a.Settings, latest.Settings); err != nil || ok {
		t.Fatal("stale writer", ok, err)
	}
}

func TestHistoryLogPagesExportAndMissingSubresources(t *testing.T) {
	s, _ := testAPI(t)
	task := model.ScanTask{ID: "history", StartedAt: time.Now(), Status: "completed"}
	get := func(path string, want int) []byte {
		r := request(t, s, "GET", "/api/scans/history/"+path, "", false)
		defer r.Body.Close()
		data, err := io.ReadAll(r.Body)
		if err != nil || r.StatusCode != want {
			t.Fatal(path, r.StatusCode, err)
		}
		return data
	}
	if err := s.Store.Save(task, nil, nil, nil); err != nil {
		t.Fatal(err)
	}
	paths := []string{"domains", "requests", "logs", "logs/page", "logs/download"}
	for _, path := range paths {
		get(path, 200)
	}
	var events []model.Event
	for i := int64(1); i <= 2101; i++ {
		events = append(events, model.Event{TaskID: task.ID, ID: i, Level: "INFO", Message: "log"})
	}
	if err := s.Store.Save(task, nil, nil, events); err != nil {
		t.Fatal(err)
	}
	for cursor, n := range map[string]int{"": 2000, "?before=102": 101, "?before=1": 0} {
		var reply struct{ Data storage.EventPage }
		if err := json.Unmarshal(get("logs/page"+cursor, 200), &reply); err != nil {
			t.Fatal(err)
		}
		p := reply.Data
		if len(p.Items) != n || p.Total != 2101 || p.First != 1 || p.Last != 2101 {
			t.Fatal(cursor, len(p.Items), p.Total, p.First, p.Last)
		}
		if n == 2000 && (p.Items[0].ID != 102 || p.Items[1999].ID != 2101) {
			t.Fatal("latest page incomplete")
		}
	}
	get("logs/page?before=-1", 400)
	text := get("logs/download", 200)
	if strings.Count(string(text), "[INFO] log\n") != 2101 {
		t.Fatal("incomplete log file")
	}
	var local strings.Builder
	s.SaveLogs = func(write func(io.Writer) error) (string, error) { return "logs.txt", write(&local) }
	resp := request(t, s, "POST", "/api/scans/history/logs/save", "", true)
	resp.Body.Close()
	if resp.StatusCode != 200 || local.String() != string(text) {
		t.Fatal("desktop and browser logs differ")
	}
	if _, err := s.Store.DB.Exec("DELETE FROM scans WHERE id=?", task.ID); err != nil {
		t.Fatal(err)
	}
	for _, path := range paths {
		get(path, 404)
	}
}
