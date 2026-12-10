package rules

import (
	"testing"

	"github.com/castorice/Castorice-WebRuleAnalyzer/backend/internal/model"
)

func TestMihomoDomainProviderBoundaries(t *testing.T) {
	origin := model.RuleOrigin{Source: "metacubex", Category: "fixture", File: "geo-lite/geosite/fixture.list", Version: "fixture-version", License: "GPL-3.0"}
	entries, warnings, err := parseMihomoDomains([]byte("# fixture\r\n+.example.net\r\nonly.example.org\n.example.org\n*.example.org\naccount.*.example.net\n"), origin)
	if err != nil || len(entries) != 2 || len(warnings) != 3 {
		t.Fatalf("unexpected conversion: entries=%+v warnings=%+v err=%v", entries, warnings, err)
	}
	if entries[0].Type != model.Domain || entries[0].Value != "only.example.org" ||
		entries[1].Type != model.Suffix || entries[1].Value != "example.net" {
		t.Fatalf("conversion changed matching boundaries: %+v", entries)
	}
	for _, entry := range entries {
		if len(entry.Origins) != 1 || entry.Origins[0] != origin {
			t.Fatalf("provenance lost: %+v", entry)
		}
	}
}
