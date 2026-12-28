package scanner

import (
	"context"
	"fmt"
	"net/http"
	"strings"
	"sync/atomic"
	"testing"
	"time"

	"github.com/castorice/Castorice-WebRuleAnalyzer/backend/internal/model"
	"github.com/chromedp/cdproto/network"
)

const smallIconSVG = `<svg xmlns="http://www.w3.org/2000/svg" width="32" height="32"><circle cx="16" cy="16" r="16" fill="green"/></svg>`

func TestLiveIconFormats(t *testing.T) {
	if got := liveIconData(testIcon(t, 32), false); !strings.HasPrefix(got, "iVBOR") {
		t.Fatal("PNG not accepted")
	}
	if got := liveIconData([]byte(smallIconSVG), true); !strings.HasPrefix(got, "svg:") {
		t.Fatal("static SVG not accepted")
	}
	if got := inlineIcon("data:image/svg+xml,%3Csvg%20xmlns=%22http://www.w3.org/2000/svg%22/%3E"); got == "" {
		t.Fatal("inline icon rejected")
	}
	for _, invalid := range []string{"", "<html/>", "<svg>", "<svg onload='x'/>", "<svg><script/></svg>", "<svg><image href='https://example.org/'/></svg>", "<svg><foreignObject/></svg>", "<svg><rect fill='url(https://example.org/)'/></svg>", smallIconSVG + strings.Repeat(" ", 48<<10)} {
		if liveIconData([]byte(invalid), true) != "" {
			t.Error("invalid SVG accepted")
		}
	}
	if inlineIcon("https://example.com/a.png") != "" || inlineIcon("data:text/html,test") != "" {
		t.Error("non-image accepted")
	}
}

func TestLiveIconsNeverChangeSavedDataOrObservation(t *testing.T) {
	const address = "https://example.com/a"
	r := newRuntime(model.ScanTask{CurrentPage: address + "#section", Pages: []model.PageRecord{{URL: address, Status: "visited"}, {URL: address, Status: "pending"}}})
	stamp := r.lastRequest
	live := &liveIcons{pages: map[string]int{}, queue: make(chan iconCandidate, 1)}
	r.live = live
	calls := 0
	r.rootTab.readIcon = func(ctx context.Context, id network.RequestID, svg bool) ([]byte, error) {
		calls++
		return []byte(smallIconSVG), nil
	}
	candidate := iconCandidate{tab: &r.rootTab, request: "1", svg: true, address: address}
	source := map[string]int{}
	r.task.RecordingPaused = true
	live.resolve(t.Context(), r, candidate, "icon", source)
	if calls != 0 {
		t.Fatal("read icon while paused")
	}
	r.task.RecordingPaused = false
	live.resolve(t.Context(), r, candidate, "icon", source)
	live.resolve(t.Context(), r, candidate, "icon", source)
	snapshot := r.snapshot()
	if calls != 1 || snapshot.CurrentFavicon != 1 || snapshot.Pages[0].Favicon != 1 || snapshot.Pages[1].Favicon != 0 {
		t.Fatalf("incorrect assignment: %+v", snapshot.Pages)
	}
	if len(r.task.Favicons) != 0 || r.task.Pages[0].Favicon != 0 || r.task.CurrentFavicon != 0 || r.lastRequest != stamp || len(r.requests) != 0 || len(r.domains) != 0 || len(r.events) != 0 {
		t.Fatal("live icon changed persistent data or observation state")
	}
}

func TestLiveFaviconDuringScan(t *testing.T) {
	var hits atomic.Int32
	m, base, sessions := fixtureWithSite(t, http.HandlerFunc(func(w http.ResponseWriter, req *http.Request) {
		switch req.URL.Path {
		case "/":
			w.Header().Set("Content-Type", "text/html")
			fmt.Fprint(w, `<title>Icon</title><link rel="icon" href="/brand.svg">`)
		case "/brand.svg":
			hits.Add(1)
			w.Header().Set("Content-Type", "image/svg+xml")
			fmt.Fprint(w, smallIconSVG)
		default:
			http.NotFound(w, req)
		}
	}))
	o := options()
	o.QuietMillis = 2400
	o.ObserveSeconds = 3
	task, err := m.Start(t.Context(), base, o)
	if err != nil {
		t.Fatal(err)
	}
	seen := false
	for until := time.Now().Add(12 * time.Second); time.Now().Before(until); {
		current, err := m.Task(task.ID)
		if err != nil {
			t.Fatal(err)
		}
		if !current.Active() {
			break
		}
		if current.CurrentFavicon == 1 && len(current.Pages) == 1 && current.Pages[0].Favicon == 1 && len(current.Favicons) == 1 && strings.HasPrefix(current.Favicons[0], "svg:") {
			seen = true
			break
		}
		time.Sleep(70 * time.Millisecond)
	}
	finished := waitTask(t, m, task.ID)
	if !seen || finished.Status != "completed" || finished.DomainCount != 1 || finished.RequestCount != 2 || hits.Load() != 1 {
		t.Fatalf("in progress=%t, status=%s, domains=%d, requests=%d, icon fetches=%d", seen, finished.Status, finished.DomainCount, finished.RequestCount, hits.Load())
	}
	if len(finished.Favicons) != 1 || !strings.HasPrefix(finished.Favicons[0], "iVBOR") {
		t.Fatal("expected the final browser thumbnail")
	}
	assertClean(t, sessions)
}
