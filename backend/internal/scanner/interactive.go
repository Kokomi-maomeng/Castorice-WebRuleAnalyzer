package scanner

import (
	"context"
	"errors"
	"net/url"
	"time"

	"github.com/castorice/Castorice-WebRuleAnalyzer/backend/internal/domain"
	"github.com/castorice/Castorice-WebRuleAnalyzer/backend/internal/model"
	"github.com/castorice/Castorice-WebRuleAnalyzer/backend/internal/security"
	"github.com/chromedp/cdproto/cdp"
	"github.com/chromedp/cdproto/network"
	"github.com/chromedp/cdproto/page"
	"github.com/chromedp/cdproto/target"
	"github.com/chromedp/chromedp"
)

const browserClosed = "browser_closed"

type pageMeta struct{ Title, URL string }

func readPageMeta() chromedp.Action[pageMeta] {
	return chromedp.Evaluate[pageMeta](`({Title: document.title, URL: location.href})`)
}

type routeVisits struct {
	location observedPage
	count    int
	first    time.Time
}

func runInteractive(scanCtx context.Context, r *runtimeTask, proxy *security.GuardProxy, startURL string, session scanBrowser) (string, error) {
	ctx := session.tab
	browser := chromedp.FromContext(session.tab)
	lost := browser.Browser.LostConnection
	tabs, err := listenInteractiveTabs(ctx, r, session.endpoint)
	if err != nil {
		return "browser_cdp_failed", browserFailure("browser_cdp_failed", "无法监听受控浏览器的新标签页", err)
	}
	defer tabs.close()
	endInteraction := func() (string, error) {
		if err := scanCtx.Err(); err != nil {
			return "interrupted", err
		}
		select {
		case <-tabs.done:
			if tabs.closedLast {
				return browserClosed, nil
			}
		default:
		}
		if session.cleanExit != nil && session.cleanExit() {
			return browserClosed, nil
		}
		return "browser_exited", errors.New("受控浏览器意外退出")
	}

	r.mu.Lock()
	r.pageFailureFor = proxy.FailureFor
	r.mu.Unlock()
	r.log("INFO", "interactive", "受控浏览器中的网页标签共同记录，可随时暂停、继续或停止，关闭最后一个标签页结束采集")
	navCtx, cancel := context.WithTimeout(ctx, time.Duration(r.snapshot().Options.NavigationSeconds)*time.Second)
	// A user can open a new tab or close the first one while its resources
	// are still loading. Do not hold up the shared limits or shutdown.
	loaded := make(chan error, 1)
	go func() {
		_, err := chromedp.RunResponse(navCtx, chromedp.Navigate(startURL))
		loaded <- err
	}()
	defer cancel()

	ticker := time.NewTicker(300 * time.Millisecond)
	defer ticker.Stop()
	for {
		r.mu.Lock()
		pageLimit, requestLimit := r.pageLimit, r.limit
		r.mu.Unlock()
		if pageLimit {
			r.refreshInteractiveTitle(ctx)
			r.log("INFO", "page_limit", "已达到自行交互的页面数量上限")
			return "page_limit", nil
		}
		if requestLimit {
			return "request_limit", nil
		}
		select {
		case <-ctx.Done():
			return endInteraction()
		case <-lost:
			return endInteraction()
		case <-tabs.done:
			return endInteraction()
		case navErr := <-loaded:
			cancel()
			if navErr != nil && ctx.Err() == nil {
				r.mu.Lock()
				r.finishInteractiveDocument(&r.rootTab, navErr, false)
				r.mu.Unlock()
			}
		case <-r.pageLimitReached:
			// Wake immediately instead of waiting for the title refresh.
		case <-ticker.C:
			r.refreshInteractiveTitle(ctx)
		}
	}
}

func navigationURL(raw string) observedPage {
	u, err := domain.NormalizeURL(raw)
	if err != nil {
		return observedPage{}
	}
	return observePage(u.String())
}

// The caller owns r.mu. The main document request follows its redirect hops
// and only commits a coverage result on a terminal network event.
func (r *runtimeTask) onInteractiveEvent(tab *scanTab, ev any) {
	switch e := ev.(type) {
	case *network.EventRequestWillBeSent:
		if e.Type != network.ResourceTypeDocument || e.FrameID != tab.mainFrame {
			return
		}
		if r.task.RecordingPaused {
			// Keep only the request identity. A new route after resuming can
			// belong to this document, without storing the paused URL.
			r.finishInteractiveDocument(tab, nil, true)
			tab.pageRequest, tab.pageRoute, tab.pageResult = e.RequestID, observedPage{}, "paused"
			return
		}
		safe := navigationURL(e.Request.URL + e.Request.URLFragment)
		if safe.display == "" {
			return
		}
		if tab.pageRequest != e.RequestID {
			r.finishInteractiveDocument(tab, errors.New("已开始另一页面导航"), true)
			if r.pageLimit {
				return
			}
		}
		tab.pageRequest, tab.pageLoader, tab.pageURL = e.RequestID, e.LoaderID, safe
		tab.pageStart, tab.mainStatus = wallTime(e.WallTime), 0
		r.currentTab = tab
		tab.pageRoute, tab.pageResult, tab.pendingRoutes = observedPage{}, "", nil
		r.task.CurrentPage, r.task.MainStatus, r.task.PageTitle = safe.display, 0, ""
		r.task.Diagnostic = nil
		r.pageVersion++
		r.revision++
	case *network.EventResponseReceived:
		if e.RequestID != tab.pageRequest || e.Response == nil {
			return
		}
		if tab.pageResult == "paused" && e.Response.Status >= 200 && e.Response.Status < 400 {
			tab.pageResult = "resumable"
		} else if tab.pageURL.display != "" {
			tab.mainStatus = int(e.Response.Status)
			if r.currentTab == tab {
				r.task.MainStatus = tab.mainStatus
			}
			r.revision++
		}
	case *network.EventLoadingFinished:
		if tab.pageURL.display != "" && e.RequestID == tab.pageRequest {
			r.finishInteractiveDocument(tab, nil, false)
		}
	case *network.EventLoadingFailed:
		if tab.pageURL.display != "" && e.RequestID == tab.pageRequest {
			r.finishInteractiveDocument(tab, errors.New(e.ErrorText), e.Canceled)
		} else if e.RequestID == tab.pageRequest && tab.pageResult == "resumable" {
			tab.pageRequest = ""
		}
	case *page.EventFrameNavigated:
		if tab.pageURL.display != "" && e.Frame.ID == tab.mainFrame && e.Frame.LoaderID == tab.pageLoader {
			if safe := navigationURL(e.Frame.URL + e.Frame.URLFragment); safe.display != "" {
				tab.pageURL = safe
				if r.currentTab == tab && tab.pageRoute.display == "" {
					r.task.CurrentPage = safe.display
				}
				r.revision++
			}
		}
	case *page.EventNavigatedWithinDocument:
		if r.task.RecordingPaused || e.FrameID != tab.mainFrame || tab.pageRequest == "" {
			return
		}
		// Replacing history state for the current route is not a new page visit.
		previous := tab.pageRoute
		if previous.display == "" {
			previous = tab.pageURL
		}
		if safe := navigationURL(e.URL); safe.display != "" && safe.key != previous.key {
			if tab.pageResult == "paused" {
				return
			}
			if tab.pageResult == "resumable" {
				tab.pageResult = "visited"
				tab.mainStatus = 0
			}
			r.currentTab = tab
			r.task.MainStatus, r.task.Diagnostic = tab.mainStatus, nil
			r.task.CurrentPage, r.task.PageTitle, tab.pageRoute = safe.display, "", safe
			// A same-document navigation has no new Document request.
			first := time.Now().UTC()
			r.pageVersion++
			if tab.pageResult == "visited" {
				r.saveInteractivePage(safe, model.PageRecord{Status: "visited", FirstVisitedAt: first, FirstVisitRoute: true})
			} else if tab.pageResult == "" {
				r.queueRoute(tab, safe, first)
			}
			r.logLocked("DEBUG", "spa", "同文档导航: "+safe.display)
		}
	}
}

// SPA scripts can change routes before the document finishes. Keep first
// visit order and bounded counts until its terminal status is known.
func (r *runtimeTask) queueRoute(tab *scanTab, location observedPage, first time.Time) {
	for i := range tab.pendingRoutes {
		if tab.pendingRoutes[i].location.key == location.key {
			tab.pendingRoutes[i].count++
			return
		}
	}
	if len(tab.pendingRoutes) < r.task.Options.MaxPages {
		tab.pendingRoutes = append(tab.pendingRoutes, routeVisits{location, 1, first})
	}
}

func (r *runtimeTask) finishInteractiveDocument(tab *scanTab, err error, interrupted bool) {
	if tab.pageURL.display == "" || r.pageLimit {
		return
	}
	location := tab.pageURL
	record := model.PageRecord{Status: "visited"}
	tab.pageURL = observedPage{}
	status := tab.mainStatus
	switch {
	case interrupted:
		record.Status = "interrupted"
		record.Reason = "页面导航已中断"
	case err != nil || status < 200 || status >= 400:
		record.Status = "failed"
		if err == nil {
			err = errors.New("未收到成功响应")
		}
		u, _ := url.Parse(location.display)
		record.Diagnostic = security.NavigationFailure(err, status, u.Hostname())
		if r.pageFailureFor != nil {
			if d := r.pageFailureFor(u.Hostname()); d != nil {
				record.Diagnostic = d
				if d.Stage == "safety" {
					record.Status = "blocked"
				}
			}
		}
		record.Reason = record.Diagnostic.Message
		if r.currentTab == tab {
			r.task.Diagnostic = record.Diagnostic
		}
	}
	if record.Status == "visited" {
		record.FirstVisitedAt = tab.pageStart
	}
	tab.pageResult = record.Status
	r.saveInteractivePage(location, record)
	if tab.pageRoute.display == "" {
		tab.pageRoute = location
	}
	if record.Status == "visited" {
		for _, route := range tab.pendingRoutes {
			r.saveInteractivePage(route.location, model.PageRecord{Status: "visited", Visits: route.count, FirstVisitedAt: route.first, FirstVisitRoute: true})
		}
	}
	tab.pendingRoutes = nil
	if r.pageLimit && r.currentTab != tab {
		r.currentTab = tab
		r.task.MainStatus, r.task.PageTitle, r.task.Diagnostic = tab.mainStatus, "", record.Diagnostic
		r.pageVersion++
	}
}

func (r *runtimeTask) saveInteractivePage(location observedPage, record model.PageRecord) {
	if r.pageLimit {
		return
	}
	record.URL = location.display
	if record.Status == "visited" {
		record.Visits = max(1, record.Visits)
	}
	if i, exists := r.pagesByKey[location.key]; exists {
		previous := r.task.Pages[i]
		if !previous.FirstVisitedAt.IsZero() && (record.FirstVisitedAt.IsZero() || previous.FirstVisitedAt.Before(record.FirstVisitedAt)) {
			record.FirstVisitedAt, record.FirstVisitRoute = previous.FirstVisitedAt, previous.FirstVisitRoute
		}
		record.Visits += previous.Visits
		r.task.Pages[i] = record
		r.revision++
		return
	}
	r.pagesByKey[location.key] = len(r.task.Pages)
	r.task.Pages = append(r.task.Pages, record)
	if len(r.task.Pages) >= r.task.Options.MaxPages {
		// Several same-document routes can be queued before the HTTP result.
		// Pin the summary to the last page admitted, even for that burst.
		r.task.CurrentPage = location.display
		r.pageLimit = true
		close(r.pageLimitReached)
	}
	r.revision++
}

func (r *runtimeTask) refreshInteractiveTitle(ctx context.Context) {
	r.mu.Lock()
	if r.task.RecordingPaused || (r.currentTab != nil && r.currentTab.closed) {
		r.mu.Unlock()
		return
	}
	var id target.ID
	if tab := r.currentTab; tab != nil && tab != &r.rootTab {
		id = target.ID(tab.mainFrame)
	}
	version := r.pageVersion
	r.mu.Unlock()
	var meta pageMeta
	titleCtx, cancel := context.WithTimeout(ctx, 600*time.Millisecond)
	defer cancel()
	if id != "" {
		result, err := cdp.Call(titleCtx, chromedp.FromContext(ctx).Browser, target.GetTargetInfo, target.GetTargetInfoParams{TargetID: id})
		info := result.TargetInfo
		if err != nil || info == nil {
			return
		}
		meta.Title, meta.URL = info.Title, info.URL
	} else {
		var err error
		if meta, err = chromedp.Run(titleCtx, readPageMeta()); err != nil {
			return
		}
	}
	safe := navigationURL(meta.URL)
	title := []rune(security.RedactText(meta.Title))
	if len(title) > 240 {
		title = title[:240]
	}
	r.mu.Lock()
	defer r.mu.Unlock()
	if !r.task.RecordingPaused && safe.display != "" && version == r.pageVersion && safe.display == r.task.CurrentPage && r.task.PageTitle != string(title) {
		r.task.PageTitle = string(title)
		r.revision++
	}
}
