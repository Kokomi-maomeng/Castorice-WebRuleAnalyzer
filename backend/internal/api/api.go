package api

import (
	"context"
	"crypto/rand"
	"crypto/sha256"
	"crypto/subtle"
	"database/sql"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"log/slog"
	"net/http"
	"net/url"
	"sort"
	"strconv"
	"strings"
	"time"

	"github.com/castorice/Castorice-WebRuleAnalyzer/backend/internal/browser"
	"github.com/castorice/Castorice-WebRuleAnalyzer/backend/internal/config"
	"github.com/castorice/Castorice-WebRuleAnalyzer/backend/internal/exporter"
	"github.com/castorice/Castorice-WebRuleAnalyzer/backend/internal/model"
	"github.com/castorice/Castorice-WebRuleAnalyzer/backend/internal/rules"
	"github.com/castorice/Castorice-WebRuleAnalyzer/backend/internal/scanner"
	"github.com/castorice/Castorice-WebRuleAnalyzer/backend/internal/security"
	"github.com/castorice/Castorice-WebRuleAnalyzer/backend/internal/storage"
	"github.com/castorice/Castorice-WebRuleAnalyzer/backend/internal/webui"
)

type settingsForm struct {
	model.Settings
	Revision string `json:"revision,omitempty"`
}

func settingsSnapshot(s model.Settings) settingsForm {
	visible := s
	visible.RulePanelCollapsed = false
	raw, _ := json.Marshal(visible)
	return settingsForm{s, fmt.Sprintf("%x", sha256.Sum256(raw))}
}

type Server struct {
	Store        *storage.Store
	Scans        *scanner.Manager
	Rules        *rules.Manager
	BaseURL      string
	DevOrigin    string
	Token        string
	VerifyAccess func(string) bool
	SaveExport   func(string, string) (string, error)
	SaveLogs     func(func(io.Writer) error) (string, error)
}
type envelope struct {
	Data  any       `json:"data,omitempty"`
	Error *apiError `json:"error,omitempty"`
}
type apiError struct {
	Code       string            `json:"code"`
	Message    string            `json:"message"`
	Diagnostic *model.Diagnostic `json:"diagnostic,omitempty"`
}

func New(store *storage.Store, scans *scanner.Manager, rules *rules.Manager, base, dev string) (*Server, error) {
	b := make([]byte, 32)
	if _, err := rand.Read(b); err != nil {
		return nil, err
	}
	return &Server{Store: store, Scans: scans, Rules: rules, BaseURL: base, DevOrigin: dev, Token: hex.EncodeToString(b)}, nil
}

func (s *Server) Handler() http.Handler {
	mux := http.NewServeMux()
	mux.HandleFunc("GET /api/health", func(w http.ResponseWriter, r *http.Request) {
		respond(w, 200, map[string]any{"status": "ok", "version": model.Version, "name": "Castorice-WebRuleAnalyzer", "visible_browser": browser.VisibleSupported(), "browser_available": s.Scans.BrowserAvailable(), "browser_managed": s.Scans.BrowserManaged()})
	})
	mux.HandleFunc("GET /api/session", func(w http.ResponseWriter, r *http.Request) { respond(w, 200, map[string]string{"token": s.Token}) })
	mux.HandleFunc("GET /api/browsers", func(w http.ResponseWriter, r *http.Request) { respond(w, 200, browser.Detect()) })
	mux.HandleFunc("POST /api/scans", s.createScan)
	mux.HandleFunc("POST /api/scans/target", func(w http.ResponseWriter, r *http.Request) {
		var body struct {
			URL string `json:"url"`
		}
		if !decode(w, r, &body) {
			return
		}
		target, err := s.Scans.PrepareTarget(body.URL)
		if !handleError(w, err) {
			respond(w, 200, target)
		}
	})
	mux.HandleFunc("GET /api/scans/history", func(w http.ResponseWriter, r *http.Request) {
		limit, _ := strconv.Atoi(r.URL.Query().Get("limit"))
		offset, _ := strconv.Atoi(r.URL.Query().Get("offset"))
		result, err := s.Scans.History(r.URL.Query().Get("q"), limit, offset)
		if !handleError(w, err) {
			respond(w, 200, result)
		}
	})
	mux.HandleFunc("DELETE /api/scans", func(w http.ResponseWriter, r *http.Request) {
		var body struct {
			IDs []string `json:"ids"`
			All bool     `json:"all_finished"`
		}
		if !decode(w, r, &body) {
			return
		}
		result, err := s.Scans.DeleteHistory(body.IDs, body.All)
		if !handleError(w, err) {
			respond(w, 200, result)
		}
	})
	mux.HandleFunc("POST /api/network/diagnose", func(w http.ResponseWriter, r *http.Request) {
		var body struct {
			URL           string             `json:"url"`
			Options       *model.ScanOptions `json:"options"`
			CompareSecure bool               `json:"compare_secure"`
			HTTP3Mode     string             `json:"http3_mode"`
			RootOnly      bool               `json:"root_only"`
		}
		if !decode(w, r, &body) {
			return
		}
		settings, err := s.Store.Settings()
		if handleError(w, err) {
			return
		}
		o := settings.Scan
		if body.Options != nil {
			o = *body.Options
		}
		if body.RootOnly {
			target, err := s.Scans.PrepareTarget(body.URL)
			if handleError(w, err) {
				return
			}
			body.URL = target.URL
		}
		result, err := s.Scans.Diagnose(r.Context(), body.URL, o, body.CompareSecure, body.HTTP3Mode)
		if body.RootOnly {
			result.URL = result.Host
		}
		if !handleError(w, err) {
			respond(w, 200, result)
		}
	})
	mux.HandleFunc("GET /api/scans/active", func(w http.ResponseWriter, r *http.Request) {
		respond(w, 200, s.Scans.Active())
	})
	mux.HandleFunc("GET /api/scans", func(w http.ResponseWriter, r *http.Request) {
		tasks, err := s.Scans.List()
		if handleError(w, err) {
			return
		}
		respond(w, 200, tasks)
	})
	mux.HandleFunc("GET /api/scans/{id}", func(w http.ResponseWriter, r *http.Request) {
		task, err := s.Scans.Task(r.PathValue("id"))
		if handleError(w, err) {
			return
		}
		respond(w, 200, task)
	})
	mux.HandleFunc("POST /api/scans/{id}/stop", func(w http.ResponseWriter, r *http.Request) {
		if handleError(w, s.Scans.Stop(r.PathValue("id"))) {
			return
		}
		respond(w, 200, map[string]bool{"stopping": true})
	})
	mux.HandleFunc("POST /api/scans/{id}/recording", func(w http.ResponseWriter, r *http.Request) {
		var body struct {
			Paused *bool `json:"paused"`
		}
		if !decode(w, r, &body) {
			return
		}
		if body.Paused == nil {
			fail(w, 400, "invalid_recording_state", "请指定是否暂停自行交互记录")
			return
		}
		if !handleError(w, s.Scans.SetRecordingPaused(r.PathValue("id"), *body.Paused)) {
			respond(w, 200, map[string]bool{"recording_paused": *body.Paused})
		}
	})
	mux.HandleFunc("GET /api/scans/{id}/domains", func(w http.ResponseWriter, r *http.Request) {
		domains, err := s.Scans.Domains(r.PathValue("id"))
		if handleError(w, err) {
			return
		}
		respond(w, 200, domains)
	})
	mux.HandleFunc("GET /api/scans/{id}/requests", s.requests)
	mux.HandleFunc("GET /api/scans/{id}/events", s.events)
	mux.HandleFunc("GET /api/scans/{id}/logs/page", s.logPage)
	mux.HandleFunc("GET /api/scans/{id}/logs/download", s.downloadLogs)
	mux.HandleFunc("POST /api/scans/{id}/logs/save", s.downloadLogs)
	mux.HandleFunc("GET /api/scans/{id}/logs", func(w http.ResponseWriter, r *http.Request) {
		after, _ := strconv.ParseInt(r.URL.Query().Get("after"), 10, 64)
		events, err := s.Scans.Events(r.PathValue("id"), after)
		if handleError(w, err) {
			return
		}
		respond(w, 200, events)
	})
	mux.HandleFunc("GET /api/rules/sources", func(w http.ResponseWriter, r *http.Request) {
		sources := s.Rules.Sources()
		if r.URL.Query().Get("compact") == "true" {
			for i := range sources {
				sources[i].LicenseText = ""
			}
		}
		respond(w, 200, sources)
	})
	mux.HandleFunc("GET /api/rules/sources/{source}/license", func(w http.ResponseWriter, r *http.Request) {
		for _, source := range s.Rules.Sources() {
			if source.ID == r.PathValue("source") {
				respond(w, 200, source)
				return
			}
		}
		fail(w, 404, "not_found", "规则来源不存在")
	})
	mux.HandleFunc("GET /api/rules/categories", func(w http.ResponseWriter, r *http.Request) {
		all := s.Rules.Categories()
		out := []model.RuleCategory{}
		q := strings.ToLower(r.URL.Query().Get("q"))
		if len(q) > 512 {
			fail(w, 400, "invalid_query", "规则查询过长，请缩短名称或域名")
			return
		}
		for _, c := range all {
			if handleError(w, r.Context().Err()) {
				return
			}
			if q != "" && !strings.Contains(strings.ToLower(c.Name+" "+c.Source), q) &&
				!strings.Contains(c.Raw, q) && !strings.Contains(strings.ToLower(c.Raw), q) {
				continue
			}
			c.Rules = nil
			c.Raw = ""
			c.Warnings = nil
			out = append(out, c)
		}
		if q != "" {
			rank := func(c model.RuleCategory) int {
				n := strings.ToLower(c.Name)
				if n == q {
					return 0
				}
				if strings.HasPrefix(n, q) {
					return 1
				}
				if strings.Contains(n, q) {
					return 2
				}
				return 3
			}
			sort.SliceStable(out, func(i, j int) bool { return rank(out[i]) < rank(out[j]) })
		}
		respond(w, 200, out)
	})
	mux.HandleFunc("POST /api/rules/sync", s.syncRules)
	mux.HandleFunc("POST /api/rules/check", func(w http.ResponseWriter, r *http.Request) {
		var body struct {
			Source string `json:"source"`
		}
		if !decode(w, r, &body) {
			return
		}
		ctx, cancel := context.WithTimeout(r.Context(), 30*time.Second)
		defer cancel()
		source, err := s.Rules.Check(ctx, body.Source)
		if handleError(w, err) {
			return
		}
		respond(w, 200, source)
	})
	mux.HandleFunc("GET /api/rules/content", func(w http.ResponseWriter, r *http.Request) {
		c, ok := s.Rules.Category(r.URL.Query().Get("id"))
		if !ok {
			fail(w, 404, "not_found", "分类不存在")
			return
		}
		if c.Raw == "" {
			fail(w, 409, "content_missing", "请先更新或加载此分类以缓存原文")
			return
		}
		c.Rules = nil
		respond(w, 200, c)
	})
	mux.HandleFunc("POST /api/rules/load", func(w http.ResponseWriter, r *http.Request) {
		var body struct {
			ID string `json:"id"`
		}
		if !decode(w, r, &body) {
			return
		}
		ctx, cancel := context.WithTimeout(r.Context(), 90*time.Second)
		defer cancel()
		c, err := s.Rules.Load(ctx, body.ID)
		if handleError(w, err) {
			return
		}
		c.Rules = nil
		c.Raw = ""
		respond(w, 200, c)
	})
	mux.HandleFunc("DELETE /api/rules/sources/{source}", func(w http.ResponseWriter, r *http.Request) {
		if !handleError(w, s.Rules.ClearSource(r.PathValue("source"))) {
			respond(w, 200, s.Rules.Sources())
		}
	})
	mux.HandleFunc("DELETE /api/rules/cache", func(w http.ResponseWriter, r *http.Request) {
		if handleError(w, s.Rules.Clear()) {
			return
		}
		respond(w, 200, map[string]any{"cleared": true, "sources": s.Rules.Sources()})
	})
	mux.HandleFunc("DELETE /api/browser/sessions", func(w http.ResponseWriter, r *http.Request) {
		if handleError(w, s.Scans.ClearSessions()) {
			return
		}
		respond(w, 200, map[string]bool{"cleared": true})
	})
	mux.HandleFunc("POST /api/export", s.export)
	mux.HandleFunc("POST /api/desktop/export", func(w http.ResponseWriter, r *http.Request) {
		if s.SaveExport == nil {
			fail(w, 404, "not_desktop", "此接口仅在桌面模式启用")
			return
		}
		var body struct {
			Filename string `json:"filename"`
			Content  string `json:"content"`
		}
		if !decodeLimit(w, r, &body, 17<<20) {
			return
		}
		path, err := s.SaveExport(body.Filename, body.Content)
		if handleError(w, err) {
			return
		}
		respond(w, 200, map[string]string{"path": path})
	})
	mux.HandleFunc("GET /api/settings", func(w http.ResponseWriter, r *http.Request) {
		settings, err := s.Store.Settings()
		if handleError(w, err) {
			return
		}
		if s.Scans.ValidateBrowserSelection(settings.Scan.BrowserPath) != nil {
			settings.Scan.BrowserPath = ""
		}
		respond(w, 200, settingsSnapshot(settings))
	})
	mux.HandleFunc("GET /api/storage", func(w http.ResponseWriter, r *http.Request) {
		usage, err := s.Store.Usage(r.Context())
		if !handleError(w, err) {
			respond(w, 200, usage)
		}
	})
	mux.HandleFunc("POST /api/storage/compact", func(w http.ResponseWriter, r *http.Request) {
		if !handleError(w, s.Scans.CompactStorage(r.Context())) {
			respond(w, 200, map[string]bool{"compacted": true})
		}
	})
	mux.HandleFunc("PUT /api/settings", func(w http.ResponseWriter, r *http.Request) {
		current, err := s.Store.Settings()
		if handleError(w, err) {
			return
		}
		form := settingsForm{Settings: model.Settings{Language: current.Language, TaskEventLimit: current.TaskEventLimit, ThemeColor: current.ThemeColor}}
		if !decode(w, r, &form) {
			return
		}
		visible := current
		if s.Scans.ValidateBrowserSelection(visible.Scan.BrowserPath) != nil {
			visible.Scan.BrowserPath = ""
		}
		if form.Revision != "" && form.Revision != settingsSnapshot(visible).Revision {
			fail(w, 409, "settings_conflict", "其他窗口已修改设置，请核对后重新保存")
			return
		}
		settings := form.Settings
		// A settings form opened in another tab may have a stale panel preference.
		settings.RulePanelCollapsed = current.RulePanelCollapsed
		if handleError(w, config.Validate(settings)) {
			return
		}
		// Legacy clients can still save a full form, but changing the
		// independently saved mode requires a revision or the dedicated endpoint.
		if form.Revision == "" && settings.Scan.Mode != current.Scan.Mode {
			fail(w, 409, "settings_conflict", "其他窗口已修改设置，请核对后重新保存")
			return
		}
		if handleError(w, s.Scans.ValidateBrowserSelection(settings.Scan.BrowserPath)) {
			return
		}
		saved, ok, err := s.Store.SaveSettingsIfCurrent(current, settings)
		if handleError(w, err) {
			return
		}
		if !ok {
			fail(w, 409, "settings_conflict", "其他窗口已修改设置，请核对后重新保存")
			return
		}
		respond(w, 200, settingsSnapshot(saved))
	})
	mux.HandleFunc("PUT /api/settings/rule-panel", func(w http.ResponseWriter, r *http.Request) {
		var body struct {
			Collapsed *bool `json:"collapsed"`
		}
		if !decode(w, r, &body) {
			return
		}
		if body.Collapsed == nil {
			fail(w, 400, "invalid_json", "请求数据无效或超出大小限制")
			return
		}
		if !handleError(w, s.Store.SaveRulePanel(*body.Collapsed)) {
			respond(w, 200, body)
		}
	})
	mux.HandleFunc("PUT /api/settings/scan-mode", func(w http.ResponseWriter, r *http.Request) {
		var body struct {
			Mode string `json:"mode"`
		}
		if !decode(w, r, &body) || handleError(w, scanner.ValidateMode(body.Mode)) || handleError(w, s.Store.SaveScanMode(body.Mode)) {
			return
		}
		respond(w, 200, body)
	})
	mux.HandleFunc("PUT /api/settings/theme", func(w http.ResponseWriter, r *http.Request) {
		var body struct {
			Theme string `json:"theme"`
		}
		if !decode(w, r, &body) || handleError(w, config.ValidateTheme(body.Theme)) || handleError(w, s.Store.SaveTheme(body.Theme)) {
			return
		}
		respond(w, 200, body)
	})
	mux.HandleFunc("/api/", func(w http.ResponseWriter, r *http.Request) { fail(w, 404, "not_found", "接口不存在") })
	mux.Handle("/", webui.Handler(func() (string, string, string) {
		settings, err := s.Store.Settings()
		if err != nil {
			return "", "", "system"
		}
		return settings.Theme, settings.ThemeColor, settings.Language
	}))
	return s.guard(apiBudgets(mux))
}

func (s *Server) guard(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		defer func() {
			if recovered := recover(); recovered != nil {
				if recovered == http.ErrAbortHandler {
					panic(recovered)
				}
				slog.Error("API panic", "type", fmt.Sprintf("%T", recovered))
				fail(w, 500, "internal_error", "服务处理失败，请查看日志")
			}
		}()
		w.Header().Set("X-Content-Type-Options", "nosniff")
		w.Header().Set("Cache-Control", "no-store")
		base, _ := url.Parse(s.BaseURL)
		if !strings.EqualFold(r.Host, base.Host) {
			fail(w, 403, "host_denied", "本地 API Host 不匹配")
			return
		}
		origin := r.Header.Get("Origin")
		allowed := origin == "" || origin == s.BaseURL || s.DevOrigin != "" && origin == s.DevOrigin
		// Opening the GUI from another tab/launcher is a legitimate top-level
		// navigation. Keep cross-site API reads/writes denied; only the static
		// document navigation may omit the same-origin requirement.
		topDocument := r.Method == http.MethodGet && r.Header.Get("Sec-Fetch-Mode") == "navigate" && !strings.HasPrefix(r.URL.Path, "/api/")
		if !allowed && !topDocument || r.Header.Get("Sec-Fetch-Site") == "cross-site" && !(s.DevOrigin != "" && origin == s.DevOrigin) && !topDocument {
			fail(w, 403, "origin_denied", "不允许来自其他站点的请求")
			return
		}
		if s.VerifyAccess != nil {
			user, password, ok := r.BasicAuth()
			if !ok || user != "castorice" || !s.VerifyAccess(password) {
				w.Header().Set("WWW-Authenticate", `Basic realm="Castorice WebRuleAnalyzer", charset="UTF-8"`)
				fail(w, 401, "access_required", "需要服务访问凭据")
				return
			}
		}
		if origin == s.DevOrigin && s.DevOrigin != "" {
			w.Header().Set("Access-Control-Allow-Origin", origin)
			w.Header().Set("Vary", "Origin")
			w.Header().Set("Access-Control-Allow-Headers", "Content-Type, X-Castorice-Token")
			w.Header().Set("Access-Control-Allow-Methods", "GET, POST, PUT, DELETE, OPTIONS")
		}
		if r.Method == "OPTIONS" {
			w.WriteHeader(204)
			return
		}
		if r.Method != "GET" && r.Method != "HEAD" {
			token := r.Header.Get("X-Castorice-Token")
			if subtle.ConstantTimeCompare([]byte(token), []byte(s.Token)) != 1 {
				fail(w, 403, "token_required", "操作令牌失效，请刷新页面后重试")
				return
			}
		}
		next.ServeHTTP(w, r)
	})
}

func (s *Server) createScan(w http.ResponseWriter, r *http.Request) {
	var body struct {
		URL      string             `json:"url"`
		Options  *model.ScanOptions `json:"options"`
		RootOnly bool               `json:"root_only"`
	}
	if !decode(w, r, &body) {
		return
	}
	settings, err := s.Store.Settings()
	if handleError(w, err) {
		return
	}
	options := settings.Scan
	if body.Options != nil {
		options = *body.Options
	} else if s.Scans.ValidateBrowserSelection(options.BrowserPath) != nil {
		options.BrowserPath = ""
	}
	start := s.Scans.Start
	if body.RootOnly {
		start = s.Scans.StartSite
	}
	task, err := start(r.Context(), body.URL, options)
	if handleError(w, err) {
		return
	}
	respond(w, 201, task)
}
func (s *Server) requests(w http.ResponseWriter, r *http.Request) {
	q := r.URL.Query()
	limit, _ := strconv.Atoi(q.Get("limit"))
	offset, _ := strconv.Atoi(q.Get("offset"))
	requests, total, err := s.Scans.Requests(r.PathValue("id"), storage.RequestFilter{Host: q.Get("host"), ExactHost: q.Get("exact_host") == "true", Method: q.Get("method"), Type: q.Get("type"), Status: q.Get("status"), Limit: limit, Offset: offset})
	if handleError(w, err) {
		return
	}
	respond(w, 200, map[string]any{"items": requests, "total": total})
}
func (s *Server) syncRules(w http.ResponseWriter, r *http.Request) {
	var body struct {
		Source string `json:"source"`
	}
	if !decode(w, r, &body) {
		return
	}
	ctx, cancel := context.WithTimeout(r.Context(), 10*time.Minute)
	defer cancel()
	if handleError(w, s.Rules.Sync(ctx, body.Source)) {
		return
	}
	respond(w, 200, s.Rules.Sources())
}
func (s *Server) export(w http.ResponseWriter, r *http.Request) {
	var job model.ExportJob
	// Large category selections can contain many excluded rule keys.
	if !decodeLimit(w, r, &job, 16<<20) {
		return
	}
	if _, err := s.Scans.Task(job.TaskID); handleError(w, err) {
		return
	}
	domains, err := s.Scans.DomainsContext(r.Context(), job.TaskID)
	if handleError(w, err) {
		return
	}
	categories := []model.RuleCategory{}
	if job.Mode == "merged" {
		seen := map[string]bool{}
		for _, id := range job.CategoryIDs {
			if seen[id] {
				continue
			}
			seen[id] = true
			c, ok := s.Rules.Category(id)
			if !ok || !c.Loaded {
				fail(w, 400, "category_unavailable", "分类尚未加载，请先在规则库中加载该分类")
				return
			}
			categories = append(categories, c)
			if expected, supplied := job.CategoryVersions[id]; supplied && expected != c.Version+":"+c.ContentHash {
				fail(w, 409, "rules_changed", "规则已更新，请等待预览重新计算后再导出")
				return
			}
		}
	}
	result, err := exporter.BuildContext(r.Context(), job, domains, categories)
	if errors.Is(err, exporter.ErrExportTooLarge) {
		fail(w, 422, "export_too_large", err.Error())
		return
	}
	if handleError(w, err) {
		return
	}
	payload, err := json.Marshal(envelope{Data: result})
	if handleError(w, err) {
		return
	}
	if len(payload) > model.MaxExportBytes {
		fail(w, 422, "export_too_large", exporter.ErrExportTooLarge.Error())
		return
	}
	w.Header().Set("Content-Type", "application/json; charset=utf-8")
	_, _ = w.Write(payload)
}

func (s *Server) events(w http.ResponseWriter, r *http.Request) {
	id := r.PathValue("id")
	if _, err := s.Scans.Task(id); handleError(w, err) {
		return
	}
	flusher, ok := w.(http.Flusher)
	if !ok {
		fail(w, 500, "stream_unavailable", "实时事件不可用")
		return
	}
	w.Header().Set("Content-Type", "text/event-stream")
	w.Header().Set("Cache-Control", "no-cache")
	w.Header().Set("X-Accel-Buffering", "no")
	last := int64(-2)
	ticker := time.NewTicker(500 * time.Millisecond)
	defer ticker.Stop()
	heartbeat := time.NewTicker(10 * time.Second)
	defer heartbeat.Stop()
	write := func() bool {
		revision := s.Scans.Revision(id)
		if revision == last {
			return true
		}
		task, err := s.Scans.Task(id)
		if err != nil {
			return false
		}
		// Persist the final snapshot before announcing it to clients.
		if revision >= 0 && !task.Active() {
			return true
		}
		b, _ := json.Marshal(task)
		_ = http.NewResponseController(w).SetWriteDeadline(time.Now().Add(5 * time.Second))
		if _, err = fmt.Fprintf(w, "id: %d\nevent: update\ndata: %s\n\n", revision, b); err != nil {
			return false
		}
		flusher.Flush()
		last = revision
		return task.Active()
	}
	if !write() {
		return
	}
	for {
		select {
		case <-r.Context().Done():
			return
		case <-ticker.C:
			if !write() {
				return
			}
		case <-heartbeat.C:
			_ = http.NewResponseController(w).SetWriteDeadline(time.Now().Add(5 * time.Second))
			if _, err := fmt.Fprint(w, ": keepalive\n\n"); err != nil {
				return
			}
			flusher.Flush()
		}
	}
}

func decode(w http.ResponseWriter, r *http.Request, out any) bool {
	return decodeLimit(w, r, out, 2<<20)
}
func decodeLimit(w http.ResponseWriter, r *http.Request, out any, limit int64) bool {
	control := http.NewResponseController(w)
	if control.SetReadDeadline(time.Now().Add(20*time.Second)) == nil {
		defer control.SetReadDeadline(time.Time{})
	}
	r.Body = http.MaxBytesReader(w, r.Body, limit)
	decoder := json.NewDecoder(r.Body)
	decoder.DisallowUnknownFields()
	if err := decoder.Decode(out); err != nil {
		fail(w, 400, "invalid_json", "请求数据无效或超出大小限制")
		return false
	}
	if err := decoder.Decode(new(any)); err != io.EOF {
		fail(w, 400, "invalid_json", "请求只能包含一个 JSON 对象")
		return false
	}
	return true
}
func respond(w http.ResponseWriter, status int, data any) {
	w.Header().Set("Content-Type", "application/json; charset=utf-8")
	w.WriteHeader(status)
	_ = json.NewEncoder(w).Encode(envelope{Data: data})
}
func fail(w http.ResponseWriter, status int, code, message string) {
	w.Header().Set("Content-Type", "application/json; charset=utf-8")
	w.WriteHeader(status)
	_ = json.NewEncoder(w).Encode(envelope{Error: &apiError{Code: code, Message: message}})
}
func handleError(w http.ResponseWriter, err error) bool {
	if err == nil {
		return false
	}
	if errors.Is(err, context.Canceled) {
		return true
	} else if errors.Is(err, context.DeadlineExceeded) {
		fail(w, 504, "operation_timeout", "操作超时，请稍后重试")
	} else if errors.Is(err, sql.ErrNoRows) {
		fail(w, 404, "not_found", "扫描任务不存在")
	} else if errors.Is(err, scanner.ErrBusy) {
		fail(w, 409, "scan_busy", err.Error())
	} else if errors.Is(err, scanner.ErrRecordingInactive) {
		fail(w, 409, "recording_inactive", err.Error())
	} else if errors.Is(err, storage.ErrActiveHistory) {
		fail(w, 409, "history_active", err.Error())
	} else {
		d := security.Explain(err)
		w.Header().Set("Content-Type", "application/json; charset=utf-8")
		w.WriteHeader(400)
		_ = json.NewEncoder(w).Encode(envelope{Error: &apiError{Code: d.Code, Message: d.Message, Diagnostic: d}})
	}
	return true
}
