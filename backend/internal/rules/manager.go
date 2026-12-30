package rules

import (
	"archive/tar"
	"bytes"
	"compress/gzip"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"path"
	"sort"
	"strings"
	"sync"
	"time"

	"github.com/castorice/Castorice-WebRuleAnalyzer/backend/internal/model"
	"github.com/castorice/Castorice-WebRuleAnalyzer/backend/internal/storage"
)

type Manager struct {
	mu         sync.RWMutex
	operation  sync.Mutex
	store      *storage.Store
	client     *http.Client
	sources    map[string]model.RuleSource
	categories map[string]model.RuleCategory
}

const (
	v2flyRepo       = "v2fly/domain-list-community"
	metaRepo        = "MetaCubeX/meta-rules-dat"
	blackmatrixRepo = "blackmatrix7/ios_rule_script"
)

func defaults() []model.RuleSource {
	return []model.RuleSource{
		{ID: "v2fly", Name: "v2fly / domain-list-community", Repository: "https://github.com/" + v2flyRepo, License: "MIT", Status: "not_initialized"},
		{ID: "metacubex", Name: "MetaCubeX / meta-rules-dat", Repository: "https://github.com/" + metaRepo, License: "GPL-3.0", Status: "not_initialized"},
		{ID: "blackmatrix7", Name: "blackmatrix7 / ios_rule_script", Repository: "https://github.com/" + blackmatrixRepo, License: "GPL-2.0", ArchivedOn: "2026-11-28", Status: "not_initialized"},
	}
}

type Option func(*Manager)

// WithHTTPClient allows rule-source tests to exercise snapshot handling offline.
func WithHTTPClient(client *http.Client) Option {
	return func(m *Manager) {
		if client != nil {
			m.client = client
		}
	}
}

func NewManager(store *storage.Store, options ...Option) (*Manager, error) {
	m := &Manager{store: store, client: &http.Client{Timeout: 90 * time.Second}, sources: map[string]model.RuleSource{}, categories: map[string]model.RuleCategory{}}
	for _, option := range options {
		option(m)
	}
	for _, s := range defaults() {
		m.sources[s.ID] = s
	}
	saved, err := store.RuleSources()
	if err != nil {
		return nil, err
	}
	for _, s := range saved {
		base, known := m.sources[s.ID]
		if !known {
			continue
		}
		s.Name, s.Repository, s.License, s.ArchivedOn = base.Name, base.Repository, base.License, base.ArchivedOn
		if s.Status == "syncing" {
			if s.Version == "" {
				s.Status = "not_initialized"
			} else {
				s.Status = "cached"
			}
			s.Error = "上次更新中断，保留已有缓存"
			s.CheckedAt = nil
		}
		m.sources[s.ID] = s
	}
	categories, err := store.Categories()
	if err != nil {
		return nil, err
	}
	groups := make(map[string][]model.RuleCategory)
	for _, c := range categories {
		groups[c.Source] = append(groups[c.Source], c)
	}
	for id, s := range m.sources {
		group := groups[id]
		if !validSnapshot(s, group) {
			s.Status = "cache_invalid"
			if s.CategoryCount <= 0 {
				s.CategoryCount = len(group)
			}
			s.Error = "分类缓存损坏，请重新同步"
			s.LoadedCount = 0
			m.sources[id] = s
			continue
		}
		for _, c := range group {
			c.Broad = Broad(c.Name)
			m.categories[c.ID] = c
		}
	}
	return m, nil
}

func validSnapshot(s model.RuleSource, group []model.RuleCategory) bool {
	if s.Status == "cache_invalid" || len(group) != s.CategoryCount || (len(group) > 0) != (s.Version != "") {
		return false
	}
	loaded := 0
	for _, c := range group {
		if c.Name == "" || c.ID != s.ID+":"+c.Name || c.Version != s.Version || c.RuleCount != len(c.Rules) {
			return false
		}
		if c.Loaded {
			loaded++
		} else if len(c.Rules) > 0 {
			return false
		}
		for _, r := range c.Rules {
			if _, err := Normalize(r); err != nil {
				return false
			}
			for _, origin := range r.Origins {
				if origin.Source != s.ID || origin.Version != s.Version {
					return false
				}
			}
		}
	}
	return loaded == s.LoadedCount
}

func (m *Manager) Sources() []model.RuleSource {
	m.mu.RLock()
	defer m.mu.RUnlock()
	out := []model.RuleSource{}
	for _, s := range defaults() {
		out = append(out, m.sources[s.ID])
	}
	return out
}
func (m *Manager) Categories() []model.RuleCategory {
	m.mu.RLock()
	defer m.mu.RUnlock()
	out := []model.RuleCategory{}
	for _, c := range m.categories {
		out = append(out, c)
	}
	sort.Slice(out, func(i, j int) bool { return strings.ToLower(out[i].Name) < strings.ToLower(out[j].Name) })
	return out
}
func (m *Manager) Category(id string) (model.RuleCategory, bool) {
	m.mu.RLock()
	defer m.mu.RUnlock()
	c, ok := m.categories[id]
	if ok {
		c.LicenseURL = m.sources[c.Source].LicenseURL
	}
	return c, ok
}

func (m *Manager) fetch(ctx context.Context, address string, maxBytes int64) ([]byte, error) {
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, address, nil)
	if err != nil {
		return nil, err
	}
	req.Header.Set("User-Agent", "Castorice-WebRuleAnalyzer/"+model.Version)
	req.Header.Set("Accept", "application/vnd.github+json")
	resp, err := m.client.Do(req)
	if err != nil {
		return nil, fmt.Errorf("无法连接规则源 %s，请检查服务端网络或代理后重试", req.URL.Hostname())
	}
	defer resp.Body.Close()
	if resp.StatusCode != 200 {
		return nil, fmt.Errorf("规则源 %s 返回 HTTP %d（GitHub 匿名 API 可能限流）", req.URL.Hostname(), resp.StatusCode)
	}
	b, err := io.ReadAll(io.LimitReader(resp.Body, maxBytes+1))
	if err != nil {
		return nil, err
	}
	if int64(len(b)) > maxBytes {
		return nil, errors.New("上游文件超过大小限制")
	}
	return b, nil
}

type treeEntry struct {
	Path string `json:"path"`
	Type string `json:"type"`
	SHA  string `json:"sha"`
	Size int64  `json:"size"`
}
type treeResponse struct {
	SHA       string      `json:"sha"`
	Truncated bool        `json:"truncated"`
	Tree      []treeEntry `json:"tree"`
}

func (m *Manager) tree(ctx context.Context, repo, ref string, recursive bool) (treeResponse, error) {
	var t treeResponse
	address := "https://api.github.com/repos/" + repo + "/git/trees/" + url.PathEscape(ref)
	if recursive {
		address += "?recursive=1"
	}
	b, err := m.fetch(ctx, address, 12<<20)
	if err == nil {
		err = json.Unmarshal(b, &t)
	}
	if err == nil && (t.Truncated || len(t.Tree) == 0) {
		err = errors.New("上游目录索引为空或被截断，请稍后重试")
	}
	return t, err
}

func (m *Manager) commit(ctx context.Context, repo, branch string) (string, *time.Time, error) {
	address := "https://api.github.com/repos/" + repo + "/commits?per_page=1"
	if branch != "" {
		address += "&sha=" + url.QueryEscape(branch)
	}
	b, err := m.fetch(ctx, address, 1<<20)
	if err != nil {
		return "", nil, err
	}
	var list []struct {
		SHA    string `json:"sha"`
		Commit struct {
			Committer struct {
				Date *time.Time `json:"date"`
			} `json:"committer"`
		} `json:"commit"`
	}
	if err = json.Unmarshal(b, &list); err != nil || len(list) == 0 || strings.TrimSpace(list[0].SHA) == "" {
		return "", nil, errors.New("无法读取上游 Commit")
	}
	return list[0].SHA, list[0].Commit.Committer.Date, nil
}

func (m *Manager) checkHead(ctx context.Context, source *model.RuleSource) error {
	repo := strings.TrimPrefix(source.Repository, "https://github.com/")
	branch := ""
	if repo == metaRepo {
		branch = "meta"
	}
	var err error
	source.RemoteVersion, source.RemoteUpdatedAt, err = m.commit(ctx, repo, branch)
	now := time.Now().UTC()
	source.CheckedAt = &now
	return err
}

func Broad(name string) bool {
	n := strings.ToLower(name)
	for _, term := range []string{"category-", "geolocation-", "google", "alphabet", "microsoft", "apple", "amazon", "cloudflare", "cdn", "ads", "advertising", "global", "proxy", "proxylite", "crypto", "cryptocurrency", "direct", "reject", "china", "cn", "private", "tld-", "gfw", "gfwlist", "download"} {
		if n == term || strings.HasPrefix(n, term) && strings.HasSuffix(term, "-") {
			return true
		}
	}
	return false
}

func (m *Manager) Sync(ctx context.Context, id string) error {
	if !m.operation.TryLock() {
		return errors.New("规则库正在更新或加载，请稍后重试")
	}
	defer m.operation.Unlock()
	m.mu.Lock()
	source, ok := m.sources[id]
	if !ok {
		m.mu.Unlock()
		return errors.New("未知规则源")
	}
	complete := source.Version != "" && source.CategoryCount > 0 && source.LoadedCount == source.CategoryCount && source.Status != "cache_invalid"
	if complete && source.ArchivedOn != "" {
		m.mu.Unlock()
		return nil
	}
	active := source
	active.Status = "syncing"
	active.Error = ""
	m.sources[id] = active
	m.mu.Unlock()

	var categories []model.RuleCategory
	err := m.checkHead(ctx, &source)
	version := source.RemoteVersion
	if err == nil && complete && version == source.Version {
		// A repeated manual request must not rewrite unchanged files or UpdatedAt.
		source.Status = "ready"
		source.Error = ""
		return m.saveMetadata(source)
	}
	if err == nil {
		switch id {
		case "v2fly":
			categories, err = m.syncV2fly(ctx, version)
		case "metacubex":
			categories, err = m.syncMetaCubeX(ctx, version)
		case "blackmatrix7":
			categories, err = m.syncBlackmatrix(ctx, version)
		}
	}
	var license, licenseURL string
	if err == nil {
		license, licenseURL, err = m.sourceLicense(ctx, source, version)
	}
	if err != nil {
		source.Error = err.Error()
		if source.Status != "cache_invalid" {
			source.Status = "error"
			if source.Version != "" {
				source.Status = "cached"
			}
		}
		if e := m.saveMetadata(source); e != nil {
			return e
		}
		return err
	}
	source.LicenseText, source.LicenseURL = license, licenseURL
	now := time.Now().UTC()
	source.Version = version
	source.UpdatedAt = &now
	source.Status = "ready"
	source.CategoryCount = len(categories)
	source.LoadedCount = 0
	source.Error = ""
	for _, c := range categories {
		if c.Loaded {
			source.LoadedCount++
		}
	}
	m.mu.Lock()
	if err = m.store.SaveSource(source, categories, true); err != nil {
		m.mu.Unlock()
		return m.fail(source, err)
	}
	m.replaceSource(source, categories)
	m.mu.Unlock()
	return nil
}

// Caller holds m.mu and has committed the replacement.
func (m *Manager) replaceSource(source model.RuleSource, categories []model.RuleCategory) {
	for key, c := range m.categories {
		if c.Source == source.ID {
			delete(m.categories, key)
		}
	}
	for _, c := range categories {
		m.categories[c.ID] = c
	}
	m.sources[source.ID] = source
}

func (m *Manager) sourceLicense(ctx context.Context, source model.RuleSource, version string) (string, string, error) {
	repo := strings.TrimPrefix(source.Repository, "https://github.com/")
	var header, marker string
	switch repo {
	case v2flyRepo:
		header, marker = "MIT License", "Permission is hereby granted"
	case blackmatrixRepo:
		header, marker = "GNU GENERAL PUBLIC LICENSE", "Version 2"
	case metaRepo:
		// The generated meta branch contains datasets. The project license lives
		// on its source branch and is pinned independently for later inspection.
		var err error
		version, _, err = m.commit(ctx, repo, "")
		if err != nil {
			return "", "", err
		}
		header, marker = "GNU GENERAL PUBLIC LICENSE", "Version 3, 29 June 2007"
	}
	raw, err := m.fetch(ctx, "https://raw.githubusercontent.com/"+repo+"/"+version+"/LICENSE", 128<<10)
	if err != nil {
		return "", "", err
	}
	license := string(raw)
	if !strings.Contains(license, header) || !strings.Contains(license, marker) {
		return "", "", errors.New("上游许可证类型发生变化或内容无效，请核对后更新适配器")
	}
	return license, source.Repository + "/blob/" + version + "/LICENSE", nil
}
func (m *Manager) fail(s model.RuleSource, err error) error {
	m.mu.Lock()
	defer m.mu.Unlock()
	old := m.sources[s.ID]
	var installed []model.RuleCategory
	for _, c := range m.categories {
		if c.Source == s.ID {
			installed = append(installed, c)
		}
	}
	if !validSnapshot(old, installed) || s.Status == "cache_invalid" {
		old.Status = "cache_invalid"
	} else {
		old.Status = "error"
	}
	old.Error = "规则缓存写入失败: " + err.Error()
	m.sources[s.ID] = old
	return err
}

// Walk only the relevant directories. A recursive query on the entire repo
// can be truncated even if the rules directory itself is small.
func (m *Manager) subtree(ctx context.Context, repo, version string, segments []string, recursive bool) (treeResponse, error) {
	tree, err := m.tree(ctx, repo, version, false)
	if err != nil {
		return treeResponse{}, err
	}
	for i, segment := range segments {
		sha := ""
		for _, entry := range tree.Tree {
			if entry.Path == segment && entry.Type == "tree" {
				sha = entry.SHA
				break
			}
		}
		if sha == "" {
			return treeResponse{}, fmt.Errorf("上游目录结构改变：未找到 %s，未替换已有缓存", segment)
		}
		tree, err = m.tree(ctx, repo, sha, recursive && i == len(segments)-1)
		if err != nil {
			return treeResponse{}, err
		}
	}
	return tree, nil
}

func (m *Manager) syncBlackmatrix(ctx context.Context, version string) ([]model.RuleCategory, error) {
	tree, err := m.subtree(ctx, blackmatrixRepo, version, []string{"rule", "Clash"}, true)
	if err != nil {
		return nil, err
	}
	out := []model.RuleCategory{}
	seen := map[string]bool{}
	for _, entry := range tree.Tree {
		name := strings.TrimSuffix(path.Base(entry.Path), ".yaml")
		if entry.Type != "blob" || !strings.HasSuffix(entry.Path, ".yaml") || path.Base(path.Dir(entry.Path)) != name || seen[name] {
			continue
		}
		seen[name] = true
		c := model.RuleCategory{ID: "blackmatrix7:" + name, Source: "blackmatrix7", Name: name, Path: "rule/Clash/" + entry.Path, Version: version, ContentHash: entry.SHA, Broad: Broad(name), Warnings: []string{}}
		out = append(out, c)
	}
	if len(out) == 0 {
		return nil, errors.New("没有发现可用的 classical YAML 分类")
	}
	// Cache every indexed YAML, with bounded concurrency. Unchanged blobs are
	// reused, while all provenance is advanced to this atomic source snapshot.
	ctx, cancel := context.WithCancel(ctx)
	defer cancel()
	jobs := make(chan int)
	var wg sync.WaitGroup
	var resultMu sync.Mutex
	var firstError error
	var totalBytes int
	for worker := 0; worker < 4; worker++ {
		wg.Add(1)
		go func() {
			defer wg.Done()
			for i := range jobs {
				c := out[i]
				old, exists := m.Category(c.ID)
				var loaded model.RuleCategory
				var e error
				if exists && old.Raw != "" && old.ContentHash == c.ContentHash {
					loaded = old
					loaded.Broad = Broad(loaded.Name)
					loaded.Version = version
					loaded.Rules = append([]model.RuleEntry(nil), old.Rules...)
					for ri := range loaded.Rules {
						loaded.Rules[ri].Origins = append([]model.RuleOrigin(nil), old.Rules[ri].Origins...)
						for oi := range loaded.Rules[ri].Origins {
							loaded.Rules[ri].Origins[oi].Version = version
						}
					}
				} else {
					loaded, e = m.downloadBlackmatrix(ctx, c)
				}
				resultMu.Lock()
				totalBytes += len(loaded.Raw)
				if totalBytes > 96<<20 && e == nil {
					e = errors.New("规则快照超过 96 MiB 限制")
				}
				if e != nil && firstError == nil {
					firstError = fmt.Errorf("下载分类 %s: %w", c.Name, e)
					cancel()
				}
				resultMu.Unlock()
				if e == nil {
					out[i] = loaded
				}
			}
		}()
	}
	for i := range out {
		if ctx.Err() != nil {
			break
		}
		jobs <- i
	}
	close(jobs)
	wg.Wait()
	if firstError != nil {
		return nil, firstError
	}
	if ctx.Err() != nil {
		return nil, ctx.Err()
	}
	return out, nil
}

func (m *Manager) downloadBlackmatrix(ctx context.Context, c model.RuleCategory) (model.RuleCategory, error) {
	b, err := m.fetch(ctx, "https://raw.githubusercontent.com/"+blackmatrixRepo+"/"+c.Version+"/"+c.Path, MaxFileBytes)
	if err != nil {
		return c, err
	}
	entries, warnings, err := ParseClash(b, model.RuleOrigin{Source: c.Source, Category: c.Name, Version: c.Version, File: c.Path, License: "GPL-2.0"})
	if err != nil {
		return c, err
	}
	c.Loaded = true
	c.Raw = string(b)
	c.Format = "yaml"
	c.Rules = entries
	c.RuleCount = len(entries)
	c.Warnings = warnings
	c.Broad = Broad(c.Name)
	return c, nil
}

func (m *Manager) syncV2fly(ctx context.Context, version string) ([]model.RuleCategory, error) {
	archive, err := m.fetch(ctx, "https://codeload.github.com/"+v2flyRepo+"/tar.gz/"+version, 20<<20)
	if err != nil {
		return nil, err
	}
	zipped, err := gzip.NewReader(bytes.NewReader(archive))
	if err != nil {
		return nil, errors.New("上游未返回有效 gzip 快照")
	}
	defer zipped.Close()
	archiveLimit := &io.LimitedReader{R: zipped, N: (64 << 20) + 1}
	reader := tar.NewReader(archiveLimit)
	files := map[string][]byte{}
	for {
		header, e := reader.Next()
		if e == io.EOF {
			break
		}
		if e != nil {
			return nil, e
		}
		parts := strings.Split(header.Name, "/")
		if header.Typeflag != tar.TypeReg || len(parts) != 3 || parts[1] != "data" || !validName(parts[2]) {
			continue
		}
		if header.Size > MaxFileBytes || header.Size < 0 {
			return nil, errors.New("源码快照中存在过大的规则文件")
		}
		content, e := io.ReadAll(io.LimitReader(reader, MaxFileBytes+1))
		if e != nil {
			return nil, e
		}
		files[parts[2]] = content
		if len(files) > 6000 {
			return nil, errors.New("源码快照分类数超过限制")
		}
	}
	if _, err := io.Copy(io.Discard, archiveLimit); err != nil {
		return nil, fmt.Errorf("规则源码快照不完整：%w", err)
	}
	if archiveLimit.N <= 1 {
		return nil, errors.New("解压后的规则源码快照超过大小限制")
	}
	if len(files) == 0 {
		return nil, errors.New("未找到 data 目录，保留已有缓存")
	}
	parser, err := NewDLCParser(files, "v2fly", version)
	if err != nil {
		return nil, err
	}
	out := []model.RuleCategory{}
	for _, name := range parser.Names() {
		if err := ctx.Err(); err != nil {
			return nil, err
		}
		entries, warnings, e := parser.ParseContext(ctx, name)
		if ctx.Err() != nil {
			return nil, ctx.Err()
		}
		if e != nil {
			return nil, fmt.Errorf("v2fly 分类 %s 转换失败，保留已有缓存：%w", name, e)
		}
		c := model.RuleCategory{ID: "v2fly:" + name, Name: name, Source: "v2fly", Version: version, Path: "data/" + name, Raw: string(files[name]), Format: "text", Loaded: true, Rules: entries, RuleCount: len(entries), Broad: Broad(name), Warnings: warnings}
		out = append(out, c)
	}
	return out, nil
}

func (m *Manager) Load(ctx context.Context, id string) (model.RuleCategory, error) {
	if !m.operation.TryLock() {
		return model.RuleCategory{}, errors.New("规则库正在更新或加载")
	}
	defer m.operation.Unlock()
	c, ok := m.Category(id)
	if !ok {
		return c, errors.New("分类不存在，请先初始化规则库")
	}
	if c.Loaded && c.Raw != "" {
		return c, nil
	}
	var err error
	if c.Source == "v2fly" {
		if !c.Loaded {
			return c, errors.New("此分类的旧缓存未转换成功，请更新整个 v2fly 来源")
		}
		// v1.1 caches contain parsed entries but no original text. Fetch the
		// exact historical file without changing its parsed rules or snapshot.
		var raw []byte
		raw, err = m.fetch(ctx, "https://raw.githubusercontent.com/"+v2flyRepo+"/"+c.Version+"/"+c.Path, MaxFileBytes)
		if err == nil {
			c.Raw = string(raw)
			c.Format = "text"
		}
	} else if c.Source == "blackmatrix7" {
		c, err = m.downloadBlackmatrix(ctx, c)
	} else {
		return c, errors.New("未知分类来源")
	}
	if err != nil {
		return c, err
	}
	m.mu.Lock()
	defer m.mu.Unlock()
	s := m.sources[c.Source]
	if old := m.categories[id]; !old.Loaded && c.Loaded {
		s.LoadedCount++
	}
	if err = m.store.SaveSource(s, []model.RuleCategory{c}, false); err != nil {
		return c, err
	}
	m.categories[id] = c
	m.sources[s.ID] = s
	return c, nil
}

// ClearSource resets a single snapshot. Only publish the change after SQLite
// commits both the default metadata and the removal of its categories.
func (m *Manager) ClearSource(id string) error {
	if !m.operation.TryLock() {
		return errors.New("规则库正在操作，暂时不能清理")
	}
	defer m.operation.Unlock()
	for _, source := range defaults() {
		if source.ID != id {
			continue
		}
		m.mu.Lock()
		defer m.mu.Unlock()
		if err := m.store.SaveSource(source, nil, true); err != nil {
			return err
		}
		m.replaceSource(source, nil)
		return nil
	}
	return errors.New("未知规则源")
}

func (m *Manager) Clear() error {
	if !m.operation.TryLock() {
		return errors.New("规则库正在操作，暂时不能清理")
	}
	defer m.operation.Unlock()
	m.mu.Lock()
	defer m.mu.Unlock()
	sources := defaults()
	if err := m.store.ClearRules(sources); err != nil {
		return err
	}
	m.categories = map[string]model.RuleCategory{}
	m.sources = map[string]model.RuleSource{}
	for _, s := range sources {
		m.sources[s.ID] = s
	}
	return nil
}
