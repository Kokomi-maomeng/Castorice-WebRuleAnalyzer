package rules_test

import (
	"archive/tar"
	"bytes"
	"compress/gzip"
	"context"
	"errors"
	"io"
	"net/http"
	"path/filepath"
	"slices"
	"strings"
	"sync"
	"testing"

	"github.com/castorice/Castorice-WebRuleAnalyzer/backend/internal/model"
	"github.com/castorice/Castorice-WebRuleAnalyzer/backend/internal/rules"
	"github.com/castorice/Castorice-WebRuleAnalyzer/backend/internal/storage"
)

func testDLCArchive(t *testing.T, files map[string]string) []byte {
	t.Helper()
	var archive bytes.Buffer
	zipped := gzip.NewWriter(&archive)
	tarball := tar.NewWriter(zipped)
	for name, text := range files {
		if err := tarball.WriteHeader(&tar.Header{Name: "snapshot/data/" + name, Mode: 0600, Size: int64(len(text))}); err != nil {
			t.Fatal(err)
		}
		if _, err := io.WriteString(tarball, text); err != nil {
			t.Fatal(err)
		}
	}
	if err := tarball.Close(); err != nil {
		t.Fatal(err)
	}
	if err := zipped.Close(); err != nil {
		t.Fatal(err)
	}
	return archive.Bytes()
}

func TestV2flyConversionFailureKeepsLastSnapshot(t *testing.T) {
	store, err := storage.Open(filepath.Join(t.TempDir(), "data", "rules.db"))
	if err != nil {
		t.Fatal(err)
	}
	defer store.Close()
	old := model.RuleCategory{ID: "v2fly:app", Source: "v2fly", Name: "app", Version: "previous", Loaded: true, RuleCount: 1,
		Raw: "app.example.com\n", Rules: []model.RuleEntry{{Type: model.Suffix, Value: "app.example.com"}}}
	source := model.RuleSource{ID: "v2fly", Version: old.Version, Status: "ready", CategoryCount: 1, LoadedCount: 1}
	if err = store.SaveSource(source, []model.RuleCategory{old}, true); err != nil {
		t.Fatal(err)
	}
	archive := testDLCArchive(t, map[string]string{"app": "replacement.example.net\n", "broken": "include:missing-file\n"})
	client := &http.Client{Transport: transportFunc(func(req *http.Request) (*http.Response, error) {
		if req.URL.Host == "api.github.com" {
			return &http.Response{StatusCode: 200, Body: io.NopCloser(strings.NewReader(`[{"sha":"newer"}]`))}, nil
		}
		if req.URL.Host == "codeload.github.com" {
			return &http.Response{StatusCode: 200, Body: io.NopCloser(bytes.NewReader(archive))}, nil
		}
		return nil, errors.New("unexpected host")
	})}
	manager, err := rules.NewManager(store, rules.WithHTTPClient(client))
	if err != nil {
		t.Fatal(err)
	}
	if err = manager.Sync(context.Background(), "v2fly"); err == nil || !strings.Contains(err.Error(), "broken") {
		t.Fatalf("expected the failed category to be reported: %v", err)
	}
	reloaded, err := rules.NewManager(store)
	if err != nil {
		t.Fatal(err)
	}
	kept, ok := reloaded.Category(old.ID)
	if !ok || kept.Version != old.Version || kept.Raw != old.Raw || sourceForTest(t, reloaded, "v2fly").Status != "cached" {
		t.Fatalf("previous snapshot lost: %+v", kept)
	}
}

type upstream struct {
	mu           sync.Mutex
	version      string
	offline      bool
	rawDownloads int
}

type transportFunc func(*http.Request) (*http.Response, error)

func (f transportFunc) RoundTrip(r *http.Request) (*http.Response, error) { return f(r) }

func sourceForTest(t *testing.T, m *rules.Manager, id string) model.RuleSource {
	t.Helper()
	sources := m.Sources()
	i := slices.IndexFunc(sources, func(source model.RuleSource) bool { return source.ID == id })
	if i < 0 {
		t.Fatalf("missing source %s", id)
	}
	return sources[i]
}

func TestManualCheckDoesNotDownloadOrReplaceSnapshot(t *testing.T) {
	store, err := storage.Open(filepath.Join(t.TempDir(), "data", "rules.db"))
	if err != nil {
		t.Fatal(err)
	}
	defer store.Close()
	// A pre-upgrade auto-update preference must not schedule any activity.
	if _, err = store.DB.Exec(`INSERT INTO rule_sources VALUES('v2fly','{"id":"v2fly","auto_update":true,"version":"one","category_count":1,"loaded_count":1,"updated_at":"2026-01-01T00:00:00Z","status":"ready"}')`); err != nil {
		t.Fatal(err)
	}
	if _, err = store.DB.Exec(`INSERT INTO rule_categories VALUES('v2fly:app','v2fly','{"id":"v2fly:app","name":"app","source":"v2fly","version":"one","loaded":true}')`); err != nil {
		t.Fatal(err)
	}
	ctx := context.Background()
	version := "one"
	calls := 0
	client := &http.Client{Transport: transportFunc(func(req *http.Request) (*http.Response, error) {
		calls++
		if !strings.Contains(req.URL.Path, "/commits") {
			t.Fatalf("unexpected download: %s", req.URL.Path)
		}
		if version == "offline" {
			return nil, errors.New("offline")
		}
		body := `[{"sha":"` + version + `","commit":{"committer":{"date":"2026-01-02T00:00:00Z"}}}]`
		return &http.Response{StatusCode: 200, Body: io.NopCloser(strings.NewReader(body))}, nil
	})}
	m, err := rules.NewManager(store, rules.WithHTTPClient(client))
	if err != nil || calls != 0 {
		t.Fatal(err, calls)
	}
	before := sourceForTest(t, m, "v2fly")
	if err = m.Sync(ctx, "v2fly"); err != nil || calls != 1 {
		t.Fatal(err, calls)
	}
	same := sourceForTest(t, m, "v2fly")
	if same.RemoteVersion != "one" || same.RemoteUpdatedAt == nil || !same.UpdatedAt.Equal(*before.UpdatedAt) {
		t.Fatal("unchanged source was rewritten", same)
	}
	version = "two"
	checked, err := m.Check(ctx, "v2fly")
	if err != nil || checked.Version != "one" || checked.RemoteVersion != "two" || checked.CheckedAt == nil || !checked.RemoteUpdatedAt.After(*checked.UpdatedAt) || calls != 2 {
		t.Fatal("check modified snapshot", checked, err)
	}
	m, err = rules.NewManager(store, rules.WithHTTPClient(client))
	if err != nil || sourceForTest(t, m, "v2fly").RemoteVersion != "two" {
		t.Fatal("version not saved", err)
	}
	version = "offline"
	checked, err = m.Check(ctx, "v2fly")
	if err == nil || checked.Error == "" || checked.Version != "one" || checked.RemoteVersion != "" || checked.RemoteUpdatedAt != nil {
		t.Fatal("failed check left stale metadata", checked)
	}
	if _, err = m.Check(ctx, "unknown"); err == nil {
		t.Fatal("unknown source accepted")
	}
}

func TestDownloadUsesCheckedSourceAndLeavesUnchangedFilesAlone(t *testing.T) {
	store, err := storage.Open(filepath.Join(t.TempDir(), "data", "rules.db"))
	if err != nil {
		t.Fatal(err)
	}
	defer store.Close()
	ctx := context.Background()
	version := "one"
	var downloads, licenses int
	client := &http.Client{Transport: transportFunc(func(req *http.Request) (*http.Response, error) {
		var body io.Reader
		switch req.URL.Host {
		case "api.github.com":
			body = strings.NewReader(`[{"sha":"` + version + `","commit":{"committer":{"date":"2026-03-01T10:00:00Z"}}}]`)
		case "codeload.github.com":
			if !strings.HasSuffix(req.URL.Path, "/"+version) {
				t.Fatal("unversioned snapshot", req.URL)
			}
			downloads++
			body = bytes.NewReader(testDLCArchive(t, map[string]string{"app": version + ".example.com\n"}))
		case "raw.githubusercontent.com":
			licenses++
			body = strings.NewReader("MIT License\nPermission is hereby granted")
		default:
			t.Fatal("unexpected host", req.URL.Host)
		}
		return &http.Response{StatusCode: 200, Body: io.NopCloser(body)}, nil
	})}
	m, err := rules.NewManager(store, rules.WithHTTPClient(client))
	if err != nil {
		t.Fatal(err)
	}
	if err = m.Sync(ctx, "v2fly"); err != nil {
		t.Fatal(err)
	}
	first := sourceForTest(t, m, "v2fly")
	if first.Version != "one" || first.UpdatedAt == nil || first.RemoteUpdatedAt == nil {
		t.Fatal(first)
	}
	version = "two"
	checked, err := m.Check(ctx, "v2fly")
	if err != nil || checked.RemoteVersion != "two" || !checked.UpdatedAt.Equal(*first.UpdatedAt) || downloads != 1 || licenses != 1 {
		t.Fatal("check downloaded or wrote data", err, checked)
	}
	before, _ := m.Category("v2fly:app")
	if before.Raw != "one.example.com\n" {
		t.Fatal(before)
	}
	for i := 0; i < 2; i++ {
		if err = m.Sync(ctx, "v2fly"); err != nil {
			t.Fatal(err)
		}
	}
	after, _ := m.Category("v2fly:app")
	if after.Raw != "two.example.com\n" || downloads != 2 || licenses != 2 {
		t.Fatal("unexpected file requests", after, downloads, licenses)
	}
	reloaded, err := rules.NewManager(store, rules.WithHTTPClient(client))
	if err != nil {
		t.Fatal(err)
	}
	last := sourceForTest(t, reloaded, "v2fly")
	if last.Version != "two" || last.Version != last.RemoteVersion || last.Error != "" || last.UpdatedAt == nil || last.UpdatedAt.Before(*first.UpdatedAt) {
		t.Fatal(last)
	}
}

func TestCheckCannotRaceDownload(t *testing.T) {
	store, err := storage.Open(filepath.Join(t.TempDir(), "data", "rules.db"))
	if err != nil {
		t.Fatal(err)
	}
	defer store.Close()
	u := &upstream{version: "snapshot1"}
	started, resume := make(chan struct{}), make(chan struct{})
	client := &http.Client{Transport: transportFunc(func(r *http.Request) (*http.Response, error) {
		if strings.Contains(r.URL.Path, "/commits") {
			close(started)
			<-resume
		}
		return u.RoundTrip(r)
	})}
	m, err := rules.NewManager(store, rules.WithHTTPClient(client))
	if err != nil {
		t.Fatal(err)
	}
	done := make(chan error, 1)
	go func() { done <- m.Sync(context.Background(), "blackmatrix7") }()
	<-started
	_, checkErr := m.Check(context.Background(), "v2fly")
	clearErr := m.Clear()
	close(resume)
	if err = <-done; err != nil || checkErr == nil || clearErr == nil {
		t.Fatal(err, checkErr, clearErr)
	}
}

func (u *upstream) RoundTrip(r *http.Request) (*http.Response, error) {
	u.mu.Lock()
	defer u.mu.Unlock()
	if u.offline {
		return nil, errors.New("fixture offline")
	}
	body := ""
	switch {
	case strings.Contains(r.URL.Path, "/commits"):
		body = `[{"sha":"` + u.version + `"}]`
	case strings.Contains(r.URL.Path, "/git/trees/clash-tree"):
		body = `{"tree":[{"path":"Facebook/Facebook.yaml","type":"blob","sha":"facebook-` + u.version + `"},{"path":"Workbench/Workbench.yaml","type":"blob","sha":"workbench-stable"}]}`
	case strings.Contains(r.URL.Path, "/git/trees/rule-tree"):
		body = `{"tree":[{"path":"Clash","type":"tree","sha":"clash-tree"}]}`
	case strings.Contains(r.URL.Path, "/git/trees/"):
		body = `{"tree":[{"path":"rule","type":"tree","sha":"rule-tree"}]}`
	case strings.HasSuffix(r.URL.Path, "/LICENSE"):
		body = "GNU GENERAL PUBLIC LICENSE\nVersion 2"
	case strings.HasSuffix(r.URL.Path, "/Facebook.yaml"):
		u.rawDownloads++
		body = "# original " + u.version + "\npayload:\n  - DOMAIN-SUFFIX,facebook.com\n  - IP-CIDR,1.2.3.0/24\n"
	case strings.HasSuffix(r.URL.Path, "/Workbench.yaml"):
		u.rawDownloads++
		body = "payload:\n  - DOMAIN-SUFFIX,workbench.example.com\n"
	default:
		return nil, errors.New("unexpected fixture URL: " + r.URL.String())
	}
	return &http.Response{StatusCode: 200, Body: io.NopCloser(strings.NewReader(body)), Header: http.Header{}}, nil
}

func TestArchivedDownloadAndIncompleteCacheRecovery(t *testing.T) {
	store, err := storage.Open(filepath.Join(t.TempDir(), "data", "rules.db"))
	if err != nil {
		t.Fatal(err)
	}
	defer store.Close()
	transport := &upstream{version: "snapshot1"}
	client := &http.Client{Transport: transport}
	manager, err := rules.NewManager(store, rules.WithHTTPClient(client))
	if err != nil {
		t.Fatal(err)
	}
	if err = manager.Sync(context.Background(), "blackmatrix7"); err != nil {
		t.Fatal(err)
	}
	source := sourceForTest(t, manager, "blackmatrix7")
	if source.Status != "ready" || source.LoadedCount != 2 || source.CheckedAt == nil {
		t.Fatalf("initial download failed: %+v", source)
	}
	facebook, ok := manager.Category("blackmatrix7:Facebook")
	if !ok || !strings.Contains(facebook.Raw, "IP-CIDR,1.2.3.0/24") || facebook.RuleCount != 1 || facebook.Broad {
		t.Fatal("raw content lost or app classified as broad", facebook)
	}
	transport.mu.Lock()
	transport.version = "snapshot2"
	transport.mu.Unlock()
	if _, err = manager.Check(context.Background(), source.ID); err != nil {
		t.Fatal(err)
	}
	if err = manager.Sync(context.Background(), source.ID); err != nil {
		t.Fatal(err)
	}
	if sourceForTest(t, manager, source.ID).Version != "snapshot1" || transport.rawDownloads != 2 {
		t.Fatal("archived source redownloaded")
	}
	// An incomplete legacy snapshot is repairable even when the upstream has retired.
	source.LoadedCount = 1
	if err = store.SaveSource(source, nil, false); err != nil {
		t.Fatal(err)
	}
	manager, err = rules.NewManager(store, rules.WithHTTPClient(client))
	if err != nil {
		t.Fatal(err)
	}
	if sourceForTest(t, manager, source.ID).Status != "cache_invalid" {
		t.Fatal("wrong loaded count was accepted")
	}
	if err = manager.Sync(context.Background(), source.ID); err != nil {
		t.Fatal(err)
	}
	transport.mu.Lock()
	downloads := transport.rawDownloads
	transport.offline = true
	transport.mu.Unlock()
	if downloads != 4 {
		t.Fatal("invalid snapshot should rebuild all files without reusing unverified rows", downloads)
	}
	workbench, _ := manager.Category("blackmatrix7:Workbench")
	if workbench.Rules[0].Origins[0].Version != "snapshot2" {
		t.Fatal("reused blob has old provenance")
	}
	if err = manager.Sync(context.Background(), source.ID); err != nil {
		t.Fatal("archived source contacted the network", err)
	}
	reloaded, err := rules.NewManager(store)
	if err != nil {
		t.Fatal(err)
	}
	if cached, ok := reloaded.Category(facebook.ID); !ok || !strings.Contains(cached.Raw, "snapshot2") {
		t.Fatal("missing snapshot after restart")
	}
}

func TestLargeAppIsNotGeneric(t *testing.T) {
	if rules.Broad("Facebook") || !rules.Broad("Google") {
		t.Fatal("classification relies on file size")
	}
}

func TestLegacyV2flyCacheGetsExactOriginalWithoutChangingRules(t *testing.T) {
	store, err := storage.Open(filepath.Join(t.TempDir(), "data", "legacy.db"))
	if err != nil {
		t.Fatal(err)
	}
	defer store.Close()
	category := model.RuleCategory{ID: "v2fly:facebook", Source: "v2fly", Name: "facebook", Version: "old-commit", Path: "data/facebook", Loaded: true, RuleCount: 1, Rules: []model.RuleEntry{{Type: model.Suffix, Value: "facebook.com"}}}
	if err = store.SaveSource(model.RuleSource{ID: "v2fly", Version: "old-commit", CategoryCount: 1, LoadedCount: 1}, []model.RuleCategory{category}, true); err != nil {
		t.Fatal(err)
	}
	raw := "# original\nfacebook.com\n"
	client := &http.Client{Transport: transportFunc(func(r *http.Request) (*http.Response, error) {
		if r.URL.Path != "/v2fly/domain-list-community/old-commit/data/facebook" {
			return nil, errors.New("wrong snapshot")
		}
		return &http.Response{StatusCode: 200, Body: io.NopCloser(strings.NewReader(raw))}, nil
	})}
	m, err := rules.NewManager(store, rules.WithHTTPClient(client))
	if err != nil {
		t.Fatal(err)
	}
	loaded, err := m.Load(context.Background(), category.ID)
	if err != nil || loaded.Raw != raw || !loaded.Loaded || loaded.Version != "old-commit" || loaded.RuleCount != 1 {
		t.Fatal("legacy cache migration changed snapshot", loaded, err)
	}
	if sourceForTest(t, m, "v2fly").LoadedCount != 1 {
		t.Fatal("legacy loaded count doubled")
	}
}

func TestRejectBrokenOrMixedSnapshots(t *testing.T) {
	for _, test := range []struct{ name, query string }{
		{"missing", "DELETE FROM rule_categories"},
		{"mixed", `UPDATE rule_categories SET payload=json_set(payload,'$.version','previous')`},
		{"wrong source", `UPDATE rule_categories SET payload=json_set(payload,'$.source','metacubex')`},
		{"count", `UPDATE rule_categories SET payload=json_set(payload,'$.rule_count',3)`},
		{"broken row", `UPDATE rule_categories SET payload='{'`},
		{"broken metadata", `UPDATE rule_sources SET payload='{'`},
	} {
		t.Run(test.name, func(t *testing.T) {
			store, err := storage.Open(filepath.Join(t.TempDir(), "data", "rules.db"))
			if err != nil {
				t.Fatal(err)
			}
			defer store.Close()
			item := model.RuleCategory{ID: "v2fly:app", Source: "v2fly", Name: "app", Loaded: true, Version: "one", RuleCount: 1, Rules: []model.RuleEntry{{Type: model.Domain, Value: "x.example.org"}}}
			source := model.RuleSource{ID: "v2fly", Status: "syncing", Version: "one", CategoryCount: 1, LoadedCount: 1}
			if err = store.SaveSource(source, []model.RuleCategory{item}, true); err != nil {
				t.Fatal(err)
			}
			m, err := rules.NewManager(store)
			if err != nil || sourceForTest(t, m, source.ID).Status != "cached" || len(m.Categories()) != 1 {
				t.Fatal("intact interrupted snapshot unavailable", err)
			}
			if _, err = store.DB.Exec(test.query); err != nil {
				t.Fatal(err)
			}
			m, err = rules.NewManager(store)
			if err != nil || sourceForTest(t, m, source.ID).Status != "cache_invalid" || len(m.Categories()) != 0 {
				t.Fatal("invalid data offered for export", err)
			}
		})
	}
}
