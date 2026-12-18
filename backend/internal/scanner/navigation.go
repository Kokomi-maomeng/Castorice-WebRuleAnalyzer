package scanner

import (
	"fmt"
	"time"

	"github.com/castorice/Castorice-WebRuleAnalyzer/backend/internal/model"
	"github.com/chromedp/cdproto/cdp"
	"github.com/chromedp/cdproto/network"
)

// Each automatic navigation has one top-level document. Long-polling fetches,
// streams and other frames must not inherit its page-load deadline.
type autoNavigation struct {
	document  network.RequestID
	loader    cdp.LoaderID
	committed bool
	assets    map[network.RequestID]bool
}

func (n *autoNavigation) track(e *network.EventRequestWillBeSent) {
	delete(n.assets, e.RequestID)
	if n.loader == "" || e.LoaderID != n.loader {
		return
	}
	switch e.Type {
	case network.ResourceTypeImage, network.ResourceTypeStylesheet, network.ResourceTypeScript, network.ResourceTypeFont:
		if n.assets == nil {
			n.assets = make(map[network.RequestID]bool)
		}
		n.assets[e.RequestID] = true
	}
}

// Called only for the per-navigation timer, never for a cancellation or the
// overall scan deadline. HTTP headers alone do not prove that the body arrived.
func (r *runtimeTask) navigationDeadline(deadline time.Time) (bool, string) {
	r.mu.Lock()
	defer r.mu.Unlock()
	n := r.navigation
	doc := r.requests[r.rootTab.active[n.document]]
	if !n.committed || doc.State != "finished" || doc.StatusCode < 200 || doc.StatusCode >= 400 {
		r.timeoutRequest(&r.rootTab, n.document, deadline, "主文档")
		return false, ""
	}
	count := 0
	for id := range n.assets {
		if r.timeoutRequest(&r.rootTab, id, deadline, "资源") {
			count++
		}
	}
	if count == 0 {
		return true, "主文档已打开，整页加载未在导航时限内结束"
	}
	return true, fmt.Sprintf("页面已打开，%d 个资源超时", count)
}

// Caller holds r.mu. Keep a real HTTP status even for a stalled response body.
func (r *runtimeTask) timeoutRequest(tab *scanTab, id network.RequestID, deadline time.Time, kind string) bool {
	req := r.requests[tab.active[id]]
	if req.State != "pending" && req.State != "responding" || req.Time.After(deadline) {
		return false
	}
	r.update(tab, id, func(req *model.NetworkRequest) {
		req.State = "timed_out"
		req.Failure = fmt.Sprintf("达到 %d 秒导航时限，%s仍未加载完成", r.task.Options.NavigationSeconds, kind)
		if !req.Time.IsZero() {
			ms := float64(deadline.Sub(req.Time)) / float64(time.Millisecond)
			req.DurationMS = &ms
		}
	})
	return true
}
