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

type routeVisits struct {
	location observedPage
	count    int
}

func runInteractive(scanCtx context.Context, r *runtimeTask, proxy *security.GuardProxy, startURL string, session scanBrowser) (string, error) {
	ctx, cancelInteraction := context.WithCancel(session.tab)
	defer cancelInteraction()
	browser := chromedp.FromContext(session.tab)
	lost := browser.Browser.LostConnection
	targetID := browser.Target.TargetID
	ended := make(chan string, 1)
	chromedp.ListenBrowser(ctx, func(event any) {
		var reason string
		switch e := event.(type) {
		case *target.EventTargetDestroyed:
			if e.TargetID == targetID {
				reason = browserClosed
			}
		case *target.EventTargetCrashed:
			if e.TargetID == targetID {
				reason = "browser_exited"
			}
		}
		if reason != "" {
			select {
			case ended <- reason:
				cancelInteraction()
			default:
			}
		}
	})
	discovery, stopDiscovery := context.WithTimeout(ctx, time.Second)
	_ = target.SetDiscoverTargets(true).Do(cdp.WithExecutor(discovery, browser.Browser))
	stopDiscovery()
	endInteraction := func() (string, error) {
		if err := scanCtx.Err(); err != nil {
			return "interrupted", err
		}
		select {
		case reason := <-ended:
			if reason == browserClosed {
				return browserClosed, nil
			}
		default:
			if session.cleanExit != nil && session.cleanExit() {
				return browserClosed, nil
			}
		}
		return "browser_exited", errors.New("受控浏览器意外退出")
	}

	r.mu.Lock()
	r.pageFailureFor = proxy.FailureFor
	r.mu.Unlock()
	r.log("INFO", "interactive", "请在受控浏览器当前标签页操作，可随时暂停、继续或停止记录。新标签页与独立 Worker 的覆盖有限。")
	navCtx, cancel := context.WithTimeout(ctx, time.Duration(r.snapshot().Options.NavigationSeconds)*time.Second)
	_, err := chromedp.RunResponse(navCtx, chromedp.Navigate(startURL))
	cancel()
	select {
	case <-ctx.Done():
		return endInteraction()
	case <-lost:
		return endInteraction()
	default:
	}
	if err != nil && ctx.Err() == nil {
		r.mu.Lock()
		r.finishInteractiveDocument(err, false)
		r.mu.Unlock()
	}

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
func (r *runtimeTask) onInteractiveEvent(ev any) {
	switch e := ev.(type) {
	case *network.EventRequestWillBeSent:
		if e.Type != network.ResourceTypeDocument || e.FrameID != r.mainFrame {
			return
		}
		if r.task.RecordingPaused {
			// A paused navigation must not replace the last captured page or
			// make a subsequent SPA event look like part of that old page.
			r.finishInteractiveDocument(nil, true)
			r.pageRequest, r.pageRoute = "", observedPage{}
			return
		}
		safe := navigationURL(e.Request.URL + e.Request.URLFragment)
		if safe.display == "" {
			return
		}
		if r.pageRequest != e.RequestID {
			r.finishInteractiveDocument(errors.New("已开始另一页面导航"), true)
		}
		r.pageRequest, r.pageLoader, r.pageURL = e.RequestID, e.LoaderID, safe
		r.pageRoute, r.pageResult, r.pendingRoutes = observedPage{}, "", nil
		r.task.CurrentPage, r.task.MainStatus, r.task.PageTitle = safe.display, 0, ""
		r.task.Diagnostic = nil
		r.pageVersion++
		r.revision++
	case *network.EventResponseReceived:
		if r.pageURL.display != "" && e.RequestID == r.pageRequest && e.Response != nil {
			r.task.MainStatus = int(e.Response.Status)
			r.revision++
		}
	case *network.EventLoadingFinished:
		if r.pageURL.display != "" && e.RequestID == r.pageRequest {
			r.finishInteractiveDocument(nil, false)
		}
	case *network.EventLoadingFailed:
		if r.pageURL.display != "" && e.RequestID == r.pageRequest {
			r.finishInteractiveDocument(errors.New(e.ErrorText), e.Canceled)
		}
	case *page.EventFrameNavigated:
		if r.pageURL.display != "" && e.Frame.ID == r.mainFrame && e.Frame.LoaderID == r.pageLoader {
			if safe := navigationURL(e.Frame.URL + e.Frame.URLFragment); safe.display != "" {
				r.pageURL = safe
				if r.pageRoute.display == "" {
					r.task.CurrentPage = safe.display
				}
				r.revision++
			}
		}
	case *page.EventNavigatedWithinDocument:
		if r.task.RecordingPaused || e.FrameID != r.mainFrame || r.pageRequest == "" {
			return
		}
		// Replacing history state for the current route is not a new page visit.
		previous := r.pageRoute
		if previous.display == "" {
			previous = r.pageURL
		}
		if safe := navigationURL(e.URL); safe.display != "" && safe.key != previous.key {
			r.task.CurrentPage, r.task.PageTitle, r.pageRoute = safe.display, "", safe
			r.pageVersion++
			if r.pageResult == "visited" {
				r.saveInteractivePage(safe, model.PageRecord{Status: "visited"})
			} else if r.pageResult == "" {
				r.queueRoute(safe)
			}
			r.logLocked("DEBUG", "spa", "同文档导航: "+safe.display)
		}
	}
}

// SPA scripts can change routes before the document finishes. Keep first
// visit order and bounded counts until its terminal status is known.
func (r *runtimeTask) queueRoute(location observedPage) {
	for i := range r.pendingRoutes {
		if r.pendingRoutes[i].location.key == location.key {
			r.pendingRoutes[i].count++
			return
		}
	}
	if len(r.pendingRoutes) < r.task.Options.MaxPages {
		r.pendingRoutes = append(r.pendingRoutes, routeVisits{location, 1})
	}
}

func (r *runtimeTask) finishInteractiveDocument(err error, interrupted bool) {
	if r.pageURL.display == "" {
		return
	}
	location := r.pageURL
	record := model.PageRecord{Status: "visited"}
	r.pageURL = observedPage{}
	status := r.task.MainStatus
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
		r.task.Diagnostic = record.Diagnostic
	}
	r.pageResult = record.Status
	r.saveInteractivePage(location, record)
	if r.pageRoute.display == "" {
		r.pageRoute = location
	}
	if record.Status == "visited" {
		for _, route := range r.pendingRoutes {
			r.saveInteractivePage(route.location, model.PageRecord{Status: "visited", Visits: route.count})
		}
	}
	r.pendingRoutes = nil
}

func (r *runtimeTask) saveInteractivePage(location observedPage, record model.PageRecord) {
	record.URL = location.display
	if record.Status == "visited" {
		record.Visits = max(1, record.Visits)
	}
	if i, exists := r.pagesByKey[location.key]; exists {
		record.Visits += r.task.Pages[i].Visits
		r.task.Pages[i] = record
		r.revision++
		return
	}
	if len(r.task.Pages) >= r.task.Options.MaxPages {
		r.pageLimit = true
		return
	}
	r.pagesByKey[location.key] = len(r.task.Pages)
	r.task.Pages = append(r.task.Pages, record)
	r.pageLimit = len(r.task.Pages) >= r.task.Options.MaxPages
	r.revision++
}

func (r *runtimeTask) refreshInteractiveTitle(ctx context.Context) {
	r.mu.Lock()
	version := r.pageVersion
	r.mu.Unlock()
	var meta struct{ Title, URL string }
	titleCtx, cancel := context.WithTimeout(ctx, 600*time.Millisecond)
	defer cancel()
	if err := chromedp.Run(titleCtx, chromedp.Evaluate(`({Title: document.title, URL: location.href})`, &meta)); err != nil {
		return
	}
	safe := navigationURL(meta.URL)
	title := []rune(security.RedactText(meta.Title))
	if len(title) > 240 {
		title = title[:240]
	}
	r.mu.Lock()
	defer r.mu.Unlock()
	if safe.display != "" && version == r.pageVersion && safe.display == r.task.CurrentPage && r.task.PageTitle != string(title) {
		r.task.PageTitle = string(title)
		r.revision++
	}
}
