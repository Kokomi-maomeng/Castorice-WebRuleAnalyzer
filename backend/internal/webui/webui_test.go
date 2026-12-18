package webui

import (
	"strings"
	"testing"
)

func TestEntryAppearance(t *testing.T) {
	const index = "<html><head></head><body></body></html>"
	for _, mode := range []string{"light", "dark", "system"} {
		got := withAppearance(index, mode, "teal")
		if mode == "system" {
			mode = "light dark"
		}
		if !strings.Contains(got, `name="color-scheme" content="`+mode+`" data-accent="teal"`) {
			t.Fatal(got)
		}
	}
	const malformed = `"><script>alert(1)</script>`
	got := withAppearance(index, malformed, malformed)
	if strings.Contains(got, "<script>") || !strings.Contains(got, `content="light dark"`) {
		t.Fatal(got)
	}
}
