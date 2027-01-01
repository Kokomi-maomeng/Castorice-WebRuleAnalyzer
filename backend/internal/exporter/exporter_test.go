package exporter

import (
	"encoding/json"
	"errors"
	"fmt"
	"strings"
	"testing"

	"github.com/castorice/Castorice-WebRuleAnalyzer/backend/internal/model"
	"go.yaml.in/yaml/v3"
)

func TestExportLanguageKeepsRulesAndUserText(t *testing.T) {
	j := job()
	j.Mode = "merged"
	records := domainRecords("app.example.com")
	rules := []model.RuleCategory{cat(model.RuleEntry{Type: model.Domain, Value: "cdn.example.com"})}
	zh, err := Build(j, records, rules)
	if err != nil {
		t.Fatal(err)
	}
	j.Language = "en"
	en, err := Build(j, records, rules)
	if err != nil {
		t.Fatal(err)
	}
	if !strings.Contains(en.Attribution, "Rule sources and licenses") || !strings.Contains(en.Content, "# Source test / app") || !strings.Contains(en.Content, "中文策略") || en.Filename != zh.Filename || !strings.Contains(zh.Content, "# 来源") {
		t.Fatal(en, zh)
	}
	if strings.SplitN(en.Content, "rules:", 2)[1] != strings.SplitN(zh.Content, "rules:", 2)[1] {
		t.Fatal("language changed rule data")
	}
}

func TestObservedExportSkipsIncompleteNames(t *testing.T) {
	result, err := Build(job(), domainRecords("unqualified", "app.example.com"), nil)
	if err != nil || result.FinalRules != 1 || result.ObservedDomains != 1 || len(result.Warnings) != 1 ||
		!strings.Contains(result.Content, "app.example.com") || strings.Contains(result.Content, "unqualified") {
		t.Fatalf("export should preserve the eligible hostname: %+v, %v", result, err)
	}
}

func TestPlainDomainsAndRootSelection(t *testing.T) {
	j := job()
	j.Format, j.Policy, j.ListOnly = "domains", "bad,policy", true
	records := domainRecords("Img.Example.ORG.", "api.example.org", "a.b.example.co.uk", "example.org", "ignored.example.net", "例子.example.com")
	j.Domains = []string{"Img.Example.ORG.", "api.example.org", "a.b.example.co.uk", "example.org", "例子.example.com"}
	out, err := Build(j, records, nil)
	if err != nil || out.Content != "a.b.example.co.uk\napi.example.org\nexample.org\nimg.example.org\nxn--fsqu00a.example.com\n" ||
		out.MIME != "text/plain" || out.Filename != "中文 规则.txt" || out.FinalRules != 5 || out.Attribution != "" {
		t.Fatal(out, err)
	}
	j.RootDomainsOnly = true
	out, err = Build(j, records, nil)
	if err != nil || out.Content != "example.co.uk\nexample.com\nexample.org\n" || out.FinalRules != 3 ||
		out.DuplicateOrCovered != 2 || len(out.Entries) != 5 || out.Entries[0].OutputDomain != "example.co.uk" {
		t.Fatal(out, err)
	}
	j.Excluded = []string{"DOMAIN,img.example.org", "DOMAIN,example.org"}
	out, err = Build(j, records, nil)
	if err != nil || out.DuplicateOrCovered != 0 || out.FinalRules != 3 {
		t.Fatal(out, err)
	}
	j.Excluded = append(j.Excluded, "DOMAIN,api.example.org")
	out, err = Build(j, records, nil)
	if err != nil || out.Content != "example.co.uk\nexample.com\n" {
		t.Fatal(out, err)
	}
	j.Format, j.Policy, j.ListOnly = "clash", "MY-POLICY", false
	out, err = Build(j, records, nil)
	if err != nil || !strings.Contains(out.Content, "DOMAIN,a.b.example.co.uk,MY-POLICY") {
		t.Fatal(out, err)
	}
}

func TestPlainDomainsMergedSources(t *testing.T) {
	j := job()
	j.Mode, j.Format, j.UseSuffix = "merged", "domains", true
	c := cat(model.RuleEntry{Type: model.Suffix, Value: "example.org"},
		model.RuleEntry{Type: model.Domain, Value: "a.example.org"},
		model.RuleEntry{Type: model.Keyword, Value: "example"},
		model.RuleEntry{Type: model.Suffix, Value: "other.example.net"})
	observed := domainRecords("a.example.org", "b.example.org")
	out, err := Build(j, observed, []model.RuleCategory{c})
	if err != nil || out.Content != "a.example.org\nb.example.org\nexample.org\nother.example.net\n" ||
		out.FinalRules != 4 || out.AddedRules != 2 || out.DuplicateOrCovered != 1 || len(out.Warnings) != 1 ||
		!strings.Contains(out.Attribution, "test / app") || len(out.Entries) != 5 {
		t.Fatal(out, err)
	}
	j.RootDomainsOnly = true
	out, err = Build(j, observed, []model.RuleCategory{c})
	if err != nil || out.Content != "example.net\nexample.org\n" || out.AddedRules != 1 ||
		out.DuplicateOrCovered != 3 || !strings.Contains(out.Attribution, "test / app") {
		t.Fatal(out, err)
	}
	j.Mode = "observed"
	if _, err = Build(j, domainRecords("co.uk"), nil); err == nil {
		t.Fatal("public suffix alone must not become a registrable domain")
	}
}

func TestMergeStopsBeforeOversizedPreview(t *testing.T) {
	j := job()
	j.Mode = "merged"
	input := make([]model.RuleEntry, 40_001)
	for i := range input {
		input[i] = model.RuleEntry{Type: model.Domain, Value: fmt.Sprintf("d%d.example.com", i)}
	}
	_, err := Build(j, domainRecords("app.example.com"), []model.RuleCategory{cat(input...)})
	if !errors.Is(err, ErrExportTooLarge) {
		t.Fatalf("expected a size error before creating a preview: %v", err)
	}
}

func domainRecords(values ...string) []model.DomainRecord {
	out := []model.DomainRecord{}
	for _, s := range values {
		out = append(out, model.DomainRecord{Hostname: s, Kind: "domain"})
	}
	return out
}
func job() model.ExportJob {
	return model.ExportJob{TaskID: "test", Mode: "observed", Format: "clash", Policy: "中文策略", Filename: "中文 规则.yaml"}
}
func cat(entries ...model.RuleEntry) model.RuleCategory {
	for i := range entries {
		entries[i].Origins = []model.RuleOrigin{{Source: "test", Category: "app", Version: "abc", License: "MIT"}}
	}
	return model.RuleCategory{ID: "test:app", Name: "app", Loaded: true, Rules: entries, RuleCount: len(entries)}
}
func TestObservedDefaultAndFormats(t *testing.T) {
	for _, format := range []string{"clash", "provider", "singbox"} {
		t.Run(format, func(t *testing.T) {
			j := job()
			j.Format = format
			result, err := Build(j, domainRecords("app.example.com", "auth.example.org"), nil)
			if err != nil {
				t.Fatal(err)
			}
			if result.FinalRules != 2 || result.AddedRules != 0 || result.Filename != "中文 规则"+map[string]string{"clash": ".yaml", "provider": ".yaml", "singbox": ".json"}[format] {
				t.Fatalf("unexpected %+v", result)
			}
			if strings.Contains(result.Content, "DOMAIN-SUFFIX") {
				t.Fatal("default broadened hostname")
			}
			if format == "singbox" {
				var parsed struct {
					Version int `json:"version"`
					Rules   []struct {
						Domains []string `json:"domain"`
					} `json:"rules"`
				}
				if json.Unmarshal([]byte(result.Content), &parsed) != nil || parsed.Version != 3 || len(parsed.Rules[0].Domains) != 2 {
					t.Fatal("invalid source set")
				}
			} else {
				var parsed map[string][]string
				if yaml.Unmarshal([]byte(result.Content), &parsed) != nil {
					t.Fatal("invalid YAML")
				}
				key := "rules"
				if format == "provider" {
					key = "payload"
				}
				if len(parsed[key]) != 2 {
					t.Fatal("wrong header")
				}
				for _, rule := range parsed[key] {
					if format == "provider" && strings.Contains(rule, "中文策略") {
						t.Fatal("provider has policy")
					}
					if format == "clash" && !strings.HasSuffix(rule, ",中文策略") {
						t.Fatal("policy lost")
					}
				}
			}
		})
	}
	j := job()
	j.ListOnly = true
	out, err := Build(j, domainRecords("example.com"), nil)
	if err != nil {
		t.Fatal(err)
	}
	var list []string
	if yaml.Unmarshal([]byte(out.Content), &list) != nil || len(list) != 1 {
		t.Fatal("list only not YAML list")
	}
}
func TestMergeAndCoverage(t *testing.T) {
	j := job()
	j.Mode = "merged"
	c := cat(model.RuleEntry{Type: model.Domain, Value: "a.example.com"}, model.RuleEntry{Type: model.Suffix, Value: "example.com"}, model.RuleEntry{Type: model.Domain, Value: "new.example.net"}, model.RuleEntry{Type: model.Keyword, Value: "app"})
	out, err := Build(j, domainRecords("a.example.com", "unique.example.org"), []model.RuleCategory{c})
	if err != nil {
		t.Fatal(err)
	}
	if out.ObservedDomains != 2 || out.FinalRules != 4 || out.AddedRules != 3 || out.DuplicateOrCovered != 1 {
		t.Fatalf("wrong actual stats: %+v", out)
	}
	if strings.Contains(out.Content, "DOMAIN,a.example.com,") {
		t.Fatal("covered exact duplicated")
	}
	if !strings.Contains(out.Content, "DOMAIN,unique.example.org,") {
		t.Fatal("A-only removed")
	}
	if !strings.Contains(out.Content, "DOMAIN,new.example.net,") {
		t.Fatal("B-only missing")
	}
	j.Excluded = []string{"DOMAIN-SUFFIX,example.com"}
	out, err = Build(j, domainRecords("a.example.com", "unique.example.org"), []model.RuleCategory{c})
	if err != nil || !strings.Contains(out.Content, "DOMAIN,a.example.com,") {
		t.Fatal("excluding parent did not restore child", err)
	}
	if _, err = Build(j, domainRecords("example.com"), nil); err == nil {
		t.Fatal("no category silently merged")
	}
}
func TestMergeEqualEmptyAndTypes(t *testing.T) {
	j := job()
	j.Mode = "merged"
	out, err := Build(j, domainRecords("example.com"), []model.RuleCategory{cat(model.RuleEntry{Type: model.Domain, Value: "example.com"})})
	if err != nil || out.FinalRules != 1 || out.AddedRules != 0 || out.DuplicateOrCovered != 1 {
		t.Fatal(out, err)
	}
	out, err = Build(j, domainRecords("example.com"), []model.RuleCategory{cat()})
	if err != nil || out.FinalRules != 1 {
		t.Fatal("empty category broke observations", err)
	}
	out, err = Build(j, domainRecords("example.com"), []model.RuleCategory{cat(model.RuleEntry{Type: model.Suffix, Value: "example.com"})})
	if err != nil || out.FinalRules != 1 || !strings.Contains(out.Content, "DOMAIN-SUFFIX") {
		t.Fatal("type semantics lost", err)
	}
	j.Domains = []string{}
	if _, err = Build(j, domainRecords("example.com"), []model.RuleCategory{cat()}); err == nil {
		t.Fatal("empty user selection ignored")
	}
}
func TestValidationAndFilename(t *testing.T) {
	for _, name := range []string{"", "x,y", "x\ny"} {
		if ValidatePolicy(name) == nil {
			t.Fatal("bad policy accepted")
		}
	}
	for _, raw := range []string{"../secret.yaml", "..\\secret.json", "CON", "中文:规则?"} {
		name := Filename(raw, ".yaml")
		if strings.ContainsAny(name, "/\\:?*") {
			t.Fatal("unsafe filename", name)
		}
	}
	j := job()
	if _, err := Build(j, []model.DomainRecord{{Hostname: "8.8.8.8", Kind: "ipv4"}}, nil); err == nil {
		t.Fatal("IP exported as domain")
	}
}

func TestNestedSuffixCoverageAndBoundary(t *testing.T) {
	j := job()
	j.Mode = "merged"
	c := cat(model.RuleEntry{Type: model.Suffix, Value: "example.com"}, model.RuleEntry{Type: model.Suffix, Value: "a.example.com"}, model.RuleEntry{Type: model.Domain, Value: "a.example.com"}, model.RuleEntry{Type: model.Domain, Value: "x.a.example.com"}, model.RuleEntry{Type: model.Domain, Value: "notexample.com"})
	for _, exclusions := range [][]string{nil, {"DOMAIN-SUFFIX,example.com"}, {"DOMAIN-SUFFIX,example.com", "DOMAIN-SUFFIX,a.example.com"}} {
		j.Excluded = exclusions
		out, err := Build(j, nil, []model.RuleCategory{c})
		if err != nil {
			t.Fatal(err)
		}
		for _, entry := range out.Entries {
			if entry.Type != model.Domain {
				continue
			}
			want := ""
			if entry.Value != "notexample.com" {
				if len(exclusions) == 0 {
					want = "DOMAIN-SUFFIX,example.com"
				} else if len(exclusions) == 1 {
					want = "DOMAIN-SUFFIX,a.example.com"
				}
			}
			if entry.CoveredBy != want {
				t.Fatalf("%s: want %q, got %q", entry.Value, want, entry.CoveredBy)
			}
		}
	}
}

func TestUncheckedChildRetainsCoverageWithoutCountingIt(t *testing.T) {
	j := job()
	j.Mode = "merged"
	j.Excluded = []string{"DOMAIN,api.example.com"}
	c := cat(model.RuleEntry{Type: model.Suffix, Value: "example.com"})
	out, err := Build(j, domainRecords("api.example.com"), []model.RuleCategory{c})
	if err != nil || out.DuplicateOrCovered != 0 || out.FinalRules != 1 || len(out.Entries) != 2 {
		t.Fatal("unexpected totals", err, out)
	}
	for _, entry := range out.Entries {
		if entry.Type == model.Domain && (entry.Selected || entry.CoveredBy != "DOMAIN-SUFFIX,example.com") {
			t.Fatalf("unexpected preview entry: %+v", entry)
		}
	}
}

func TestLargeExportRetainsAllEntries(t *testing.T) {
	entries := make([]model.RuleEntry, 30000)
	for i := range entries {
		entries[i] = model.RuleEntry{Type: model.Suffix, Value: fmt.Sprintf("d%d.example.com", i)}
	}
	j := job()
	j.Mode = "merged"
	out, err := Build(j, domainRecords("sub.d42.example.com"), []model.RuleCategory{cat(entries...)})
	if err != nil || out.FinalRules != len(entries) || len(out.Entries) != len(entries)+1 {
		t.Fatalf("large export truncated: %d, %d, %v", out.FinalRules, len(out.Entries), err)
	}
	if !strings.Contains(out.Content, "d29999.example.com") {
		t.Fatal("last entry missing")
	}
}

func TestPinnedAttribution(t *testing.T) {
	var categories []model.RuleCategory
	repos := map[string]string{"metacubex": "MetaCubeX/meta-rules-dat", "v2fly": "v2fly/domain-list-community", "blackmatrix7": "blackmatrix7/ios_rule_script"}
	for id, repo := range repos {
		file := "data/" + id
		c := cat(model.RuleEntry{Type: model.Domain, Value: id + ".example.org"})
		c.Source, c.Version, c.Path, c.ID = id, "data-rev", file, id+":app"
		c.LicenseURL = "https://github.com/" + repo + "/blob/license-rev/LICENSE"
		c.Rules[0].Origins = []model.RuleOrigin{{Source: id, Category: "app", File: file, Version: c.Version}}
		categories = append(categories, c)
	}
	for _, language := range []string{"zh-CN", "en"} {
		j := job()
		j.Language = language
		j.Mode = "merged"
		out, err := Build(j, nil, categories)
		if err != nil {
			t.Fatal(err)
		}
		for _, c := range categories {
			if !strings.Contains(out.Attribution, c.LicenseURL) || !strings.Contains(out.Attribution, repos[c.Source]+"/blob/data-rev/"+c.Path) {
				t.Fatal("missing pinned links", c.Source, out.Attribution)
			}
		}
	}
}
