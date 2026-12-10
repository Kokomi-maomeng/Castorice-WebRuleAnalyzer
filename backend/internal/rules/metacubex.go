package rules

import (
	"bufio"
	"bytes"
	"context"
	"errors"
	"fmt"
	"strings"

	"github.com/castorice/Castorice-WebRuleAnalyzer/backend/internal/model"
)

// The upstream lite collection is a small, published set of text domain
// providers. Snapshot all nonempty lists and keep the upstream bytes intact.
func (m *Manager) syncMetaCubeX(ctx context.Context, version string) ([]model.RuleCategory, error) {
	tree, err := m.subtree(ctx, metaRepo, version, []string{"geo-lite", "geosite"}, false)
	if err != nil {
		return nil, err
	}
	var out []model.RuleCategory
	totalBytes := 0
	for _, entry := range tree.Tree {
		name, list := strings.CutSuffix(entry.Path, ".list")
		if entry.Type != "blob" || !list || !validName(name) || entry.Size == 0 {
			continue
		}
		if len(out) >= 128 || entry.Size > MaxFileBytes || entry.Size < 0 {
			return nil, errors.New("MetaCubeX 精简域名快照超过分类或文件大小限制")
		}
		file := "geo-lite/geosite/" + entry.Path
		raw, err := m.fetch(ctx, "https://raw.githubusercontent.com/"+metaRepo+"/"+version+"/"+file, MaxFileBytes)
		if err != nil {
			return nil, fmt.Errorf("下载分类 %s: %w", name, err)
		}
		totalBytes += len(raw)
		if int64(len(raw)) != entry.Size || totalBytes > 16<<20 {
			return nil, errors.New("MetaCubeX 精简域名快照不完整或超过大小限制")
		}
		origin := model.RuleOrigin{Source: "metacubex", Category: name, Version: version, File: file, License: "GPL-3.0"}
		entries, warnings, err := parseMihomoDomains(raw, origin)
		if err != nil {
			return nil, fmt.Errorf("MetaCubeX 分类 %s: %w", name, err)
		}
		out = append(out, model.RuleCategory{
			ID: "metacubex:" + name, Name: name, Source: origin.Source, Version: version,
			Path: file, ContentHash: entry.SHA, Raw: string(raw), Format: "text", Loaded: true,
			Rules: entries, RuleCount: len(entries), Warnings: warnings, Broad: Broad(name),
		})
	}
	if len(out) == 0 {
		return nil, errors.New("没有发现可用的 MetaCubeX 精简域名分类")
	}
	return out, nil
}

func parseMihomoDomains(raw []byte, origin model.RuleOrigin) ([]model.RuleEntry, []string, error) {
	var entries []model.RuleEntry
	warnings := []string{}
	scanner := bufio.NewScanner(bytes.NewReader(raw))
	for line := 1; scanner.Scan(); line++ {
		value, _, _ := strings.Cut(scanner.Text(), "#")
		value = strings.TrimSpace(strings.TrimPrefix(value, "\ufeff"))
		if value == "" {
			continue
		}
		typ := model.Domain
		if suffix, found := strings.CutPrefix(value, "+."); found {
			typ, value = model.Suffix, suffix
		}
		// Mihomo's standalone dot and label wildcards have different matching
		// boundaries. Converting them to suffixes would change which hosts match.
		if strings.HasPrefix(value, ".") || strings.ContainsAny(value, "*?+") {
			warnings = append(warnings, fmt.Sprintf("第 %d 行：通配规则仅保留原文", line))
		} else if entry, err := Normalize(model.RuleEntry{Type: typ, Value: value, Origins: []model.RuleOrigin{origin}}); err != nil {
			warnings = append(warnings, fmt.Sprintf("第 %d 行：%s", line, err))
		} else {
			entries = append(entries, entry)
		}
		if len(entries) > MaxCategoryRules || len(warnings) > MaxCategoryWarnings {
			return nil, nil, errors.New("域名或转换提示数超过限制")
		}
	}
	if err := scanner.Err(); err != nil {
		return nil, nil, err
	}
	if len(entries) == 0 {
		return nil, nil, errors.New("分类没有可转换的域名规则")
	}
	return Unique(entries), warnings, nil
}
