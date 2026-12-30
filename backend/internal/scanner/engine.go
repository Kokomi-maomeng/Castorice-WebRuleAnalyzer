package scanner

import (
	"context"
	"errors"
	"fmt"
	"net/url"
	"os"
	"path/filepath"
	"time"

	"github.com/castorice/Castorice-WebRuleAnalyzer/backend/internal/browser"
	"github.com/castorice/Castorice-WebRuleAnalyzer/backend/internal/crawler"
	"github.com/castorice/Castorice-WebRuleAnalyzer/backend/internal/domain"
	"github.com/castorice/Castorice-WebRuleAnalyzer/backend/internal/model"
	"github.com/castorice/Castorice-WebRuleAnalyzer/backend/internal/security"
	cdpbrowser "github.com/chromedp/cdproto/browser"
	"github.com/chromedp/cdproto/cdp"
	"github.com/chromedp/cdproto/network"
	"github.com/chromedp/cdproto/page"
	"github.com/chromedp/chromedp"
)

type Engine struct {
	Policy      security.Policy
	SessionDir  string
	BrowserPath string
}

const sessionMarker = ".castorice-session"
const sessionOwner = "Castorice-WebRuleAnalyzer\n"

func ValidateMode(mode string) error {
	if mode != "quick" && mode != "explore" && mode != "interactive" {
		return errors.New("未知扫描模式")
	}
	return nil
}

func ValidateOptions(o model.ScanOptions) error {
	if o.DNSMode != "" && o.DNSMode != "auto" && o.DNSMode != "system" && o.DNSMode != "secure" {
		return errors.New("未知 DNS 解析模式")
	}
	if !security.ValidDNSProvider(o.DNSProvider) {
		return errors.New("未知安全 DNS 服务")
	}
	if err := security.ValidateProxy(o.UpstreamProxy); err != nil {
		return err
	}
	if err := ValidateMode(o.Mode); err != nil {
		return err
	}
	fields := []struct {
		label           string
		value, min, max int
	}{
		{"总时长 / 秒", o.MaxSeconds, 1, 3600},
		{"导航超时 / 秒", o.NavigationSeconds, 1, 120},
		{"每页观察 / 秒", o.ObserveSeconds, 1, 300},
		{"静默等待 / 毫秒", o.QuietMillis, 100, 30000},
		{"最多页面", o.MaxPages, 1, 200},
		{"探索深度", o.MaxDepth, 0, 8},
		{"页面间隔 / 毫秒", o.IntervalMillis, 0, 30000},
	}
	for _, field := range fields {
		if field.value < field.min || field.value > field.max {
			return fmt.Errorf("%s须为 %d–%d 的整数", field.label, field.min, field.max)
		}
	}
	return nil
}

func (e Engine) policyFor(o model.ScanOptions) (security.Policy, func()) {
	p := e.Policy
	p.UpstreamProxy = o.UpstreamProxy
	if p.Resolver == nil && o.DNSMode != "system" {
		resolver := security.NewResolver(o.DNSMode, o.DNSProvider, o.UpstreamProxy)
		resolver.AllowsAddress = p.AllowsAddress
		p.Resolver = resolver
		return p, resolver.Close
	}
	return p, func() {}
}

func (e Engine) run(ctx context.Context, r *runtimeTask, target, browserPath string) (string, error) {
	o := r.snapshot().Options
	policy, closeResolver := e.policyFor(o)
	defer closeResolver()
	if resolver, ok := policy.Resolver.(*security.AutoResolver); ok {
		resolver.OnFallback = func(host string) {
			r.log("INFO", "dns", "系统 DNS 返回 Fake-IP，使用固定端点 HTTPS DNS 重新校验: "+host)
		}
	}
	if err := browser.CheckSandboxUser(); err != nil {
		return "browser_start_failed", err
	}
	if err := os.MkdirAll(e.SessionDir, 0700); err != nil {
		return "profile_error", err
	}
	profile, err := os.MkdirTemp(e.SessionDir, "scan-")
	if err != nil {
		return "profile_error", err
	}
	defer func() {
		if removeProfile(profile) != nil {
			r.log("WARN", "cleanup", "临时 Profile 未完全删除，请在设置中清理残留会话。")
		}
	}()
	if err = os.WriteFile(filepath.Join(profile, sessionMarker), []byte(sessionOwner), 0600); err != nil {
		return "profile_error", err
	}
	proxy, err := security.StartProxy(ctx, policy, func(message string) { r.log("WARN", "network_guard", message) })
	if err != nil {
		return "proxy_error", err
	}
	defer proxy.Close()
	r.log("INFO", "browser", "启动独立浏览器；临时 Profile；逐连接地址保护；不采集 Cookie、认证头或正文")
	session, err := openScanBrowser(ctx, browserLaunch{
		executable: browserPath, profile: profile, crashDir: filepath.Join(e.SessionDir, "crashes"),
		proxy: proxy.Address, headless: !o.Visible && o.Mode != "interactive",
	})
	if err != nil {
		d := security.Explain(err)
		return d.Code, err
	}
	defer func() {
		r.mu.Lock()
		r.recordingFinished = true
		r.mu.Unlock()
		if err := session.close(); err != nil {
			r.log("WARN", "cleanup", "采集浏览器退出清理未完成: "+err.Error())
		}
		r.readPageIcons(profile)
		r.mu.Lock()
		r.live = nil
		r.mu.Unlock()
	}()
	tabCtx := session.tab
	if err = chromedp.Listen(tabCtx, r.onEvent); err == nil {
		err = chromedp.Do(tabCtx, chromedp.Func(func(ctx context.Context, t *chromedp.Target) error {
			if _, err := cdp.Call(ctx, t, network.Enable, network.EnableParams{}); err != nil {
				return err
			}
			if _, err := cdp.Call(ctx, t, page.Enable, page.EnableParams{}); err != nil {
				return err
			}
			result, err := cdp.Call(ctx, t, page.GetFrameTree, cdp.Empty{})
			if err != nil {
				return err
			}
			tree := result.FrameTree
			if tree != nil && tree.Frame != nil {
				r.mu.Lock()
				r.rootTab.mainFrame = tree.Frame.ID
				r.mu.Unlock()
			}
			_, err = cdp.Call(ctx, t, cdpbrowser.SetDownloadBehavior, cdpbrowser.SetDownloadBehaviorParams{Behavior: cdpbrowser.SetDownloadBehaviorBehaviorDeny})
			return err
		}))
	}
	if err != nil {
		failure := browserFailure("browser_cdp_failed", "无法初始化采集浏览器的 CDP 监听", err)
		return failure.Diagnostic.Code, failure
	}
	r.mu.Lock()
	if r.task.Status == "stopping" || ctx.Err() != nil {
		r.mu.Unlock()
		return "interrupted", ctx.Err()
	}
	r.task.Status = "running"
	r.task.Browser = filepath.Base(browserPath)
	r.revision++
	r.mu.Unlock()
	if session.endpoint == "" {
		// The local allocator writes its loopback endpoint into this task's private profile.
		if port, path := readDevToolsPort(profile); port != 0 {
			session.endpoint = fmt.Sprintf("ws://127.0.0.1:%d%s", port, path)
		}
	}
	stopIcons := r.startLiveIcons(ctx, session)
	defer stopIcons()
	if o.Mode == "interactive" {
		if session.endpoint == "" {
			return "browser_cdp_failed", errors.New("无法读取采集浏览器的调试端口")
		}
		return runInteractive(ctx, r, proxy, target, session)
	}
	lost := chromedp.FromContext(tabCtx).Browser.LostConnection
	startURL, err := domain.NormalizeURL(target)
	if err != nil {
		return "invalid_url", err
	}
	origin := domain.Origin(startURL)
	type queued struct {
		raw   string
		depth int
	}
	queue := []queued{{target, 0}}
	seen := map[string]bool{target: true}
	visited := 0
	navigationFailures := 0
	for len(queue) > 0 {
		if err = ctx.Err(); err != nil {
			return "interrupted", err
		}
		select {
		case <-lost:
			return "browser_exited", errors.New("受控浏览器已退出")
		default:
		}
		item := queue[0]
		queue = queue[1:]
		if visited >= o.MaxPages {
			r.page(item.raw, item.depth, "pending", "达到最大页面数量")
			for _, pending := range queue {
				r.page(pending.raw, pending.depth, "pending", "达到最大页面数量")
			}
			return "page_limit", nil
		}
		u, err := domain.NormalizeURL(item.raw)
		if err != nil {
			continue
		}
		if err = policy.Validate(ctx, u); err != nil {
			r.page(item.raw, item.depth, "blocked", err.Error())
			r.pageDiagnostic(item.raw, security.Explain(err))
			if visited == 0 {
				return security.Explain(err).Code, err
			}
			continue
		}
		if visited > 0 {
			if err = pause(ctx, time.Duration(o.IntervalMillis)*time.Millisecond); err != nil {
				return "interrupted", err
			}
		}
		r.page(item.raw, item.depth, "visiting", "")
		r.log("INFO", "navigation", "访问 "+security.RedactURL(item.raw))
		navCtx, cancel := context.WithTimeout(tabCtx, time.Duration(o.NavigationSeconds)*time.Second)
		deadline, _ := navCtx.Deadline()
		response, navErr := chromedp.RunResponse(navCtx, chromedp.Navigate(item.raw))
		cancel()
		var pageNote string
		if errors.Is(navErr, context.DeadlineExceeded) && ctx.Err() == nil && tabCtx.Err() == nil {
			if opened, note := r.navigationDeadline(deadline); opened {
				navErr, pageNote = nil, note
			} else {
				// Do not let a late document replace the next page.
				stopCtx, stop := context.WithTimeout(tabCtx, time.Second)
				_, _ = cdp.Call(stopCtx, chromedp.FromContext(tabCtx).Target, page.StopLoading, cdp.Empty{})
				stop()
			}
		}
		if navErr == nil && response != nil && response.Status >= 400 {
			navErr = fmt.Errorf("目标页面返回 HTTP %d", response.Status)
		}
		r.mu.Lock()
		status := r.task.MainStatus
		r.mu.Unlock()
		if response != nil {
			status = int(response.Status)
		}
		if response != nil {
			r.mu.Lock()
			r.task.MainStatus = status
			if response.URL != "" {
				r.task.CurrentPage = security.RedactPageURL(response.URL)
			}
			r.revision++
			r.mu.Unlock()
		}
		if ctx.Err() == nil && (navErr == nil || status >= 400) {
			metadataCtx, metadataCancel := context.WithTimeout(tabCtx, 2*time.Second)
			if info, e := chromedp.Run(metadataCtx, readPageMeta()); e == nil {
				title, current := info.Title, info.URL
				if len([]rune(title)) > 240 {
					title = string([]rune(title)[:240])
				}
				if parsed, e := url.Parse(current); e == nil && (parsed.Scheme == "http" || parsed.Scheme == "https") {
					r.mu.Lock()
					r.task.PageTitle = security.RedactText(title)
					r.task.CurrentPage = security.RedactPageURL(current)
					r.mu.Unlock()
				}
			}
			metadataCancel()
		}
		visited++
		if navErr != nil {
			d := security.NavigationFailure(navErr, status, u.Hostname())
			if guarded := proxy.FailureFor(r.lastDocumentHost(u.Hostname())); guarded != nil {
				d = guarded
			}
			navErr = &security.Failure{Diagnostic: *d, Cause: navErr}
			navigationFailures++
			r.page(item.raw, item.depth, "failed", security.RedactText(navErr.Error()))
			r.pageDiagnostic(item.raw, d)
			r.log("WARN", "navigation", "页面导航未完成: "+security.RedactText(navErr.Error()))
			if ctx.Err() != nil {
				return "interrupted", ctx.Err()
			}
			select {
			case <-lost:
				return "browser_exited", errors.New("受控浏览器意外退出")
			default:
			}
		} else {
			r.page(item.raw, item.depth, "visited", pageNote)
			if pageNote != "" {
				r.log("WARN", "page_loaded", pageNote+"，继续监听异步请求")
			} else {
				r.log("INFO", "page_loaded", "页面已加载，继续监听异步请求")
			}
		}
		if navErr != nil {
			if o.Mode == "quick" {
				return "navigation_failed", navErr
			}
			continue
		}
		_, _ = chromedp.Run(tabCtx, chromedp.Evaluate[chromedp.Void](`window.scrollTo({top:Math.min(document.body.scrollHeight,12000),behavior:'instant'})`))
		observedAt := time.Now()
		observationEnd, err := waitObservation(tabCtx, r, time.Duration(o.ObserveSeconds)*time.Second, time.Duration(o.QuietMillis)*time.Millisecond, lost)
		r.pageObservation(item.raw, observationEnd, time.Since(observedAt))
		if err != nil {
			if ctx.Err() == nil {
				return "browser_exited", err
			}
			return "interrupted", err
		}
		if o.Mode == "quick" {
			r.mu.Lock()
			limited := r.limit
			r.mu.Unlock()
			if limited {
				return "request_limit", nil
			}
			return "completed", nil
		}
		r.mu.Lock()
		limited := r.limit
		r.mu.Unlock()
		if limited {
			return "request_limit", nil
		}
		if links, readErr := chromedp.Run(tabCtx, chromedp.Evaluate[struct {
			URL   string
			Links []string
		}](`({URL:location.href,Links:Array.from(document.querySelectorAll('a[href]')).slice(0,1000).map(a=>/^https?:/i.test(a.href)?a.href.slice(0,8193):'about:')})`)); readErr != nil {
			r.log("WARN", "explore", "本页链接发现失败，继续处理队列")
		} else {
			current, rawLinks := links.URL, links.Links
			base, _ := url.Parse(current)
			if base == nil {
				return "navigation_failed", errors.New("无法读取最终页面地址")
			}
			if err = policy.Validate(ctx, base); err != nil {
				return "unsafe_target", err
			}
			r.mu.Lock()
			r.task.CurrentPage = security.RedactPageURL(current)
			r.revision++
			r.mu.Unlock()
			if domain.Origin(base) != origin {
				canonical, allowed := crawler.CanonicalOrigin(startURL, base)
				if !allowed {
					r.log("WARN", "explore", "跳转到不同站点，仅观察当前页；可使用最终页面地址重新分析。")
					return "origin_changed", nil
				}
				origin = canonical
				seen[current] = true
				r.log("INFO", "explore", "已采用通过地址校验的规范来源继续同源探索: "+security.RedactPageURL(current))
			}
			for _, raw := range rawLinks {
				if len(seen) >= 2000 {
					break
				}
				link, reason := crawler.SafeLink(base, raw, origin)
				if reason != "" {
					r.page(raw, item.depth+1, "skipped", reason)
					continue
				}
				if seen[link] {
					continue
				}
				seen[link] = true
				if item.depth >= o.MaxDepth {
					r.page(link, item.depth+1, "pending", "达到最大探索深度")
					continue
				}
				queue = append(queue, queued{link, item.depth + 1})
				r.page(link, item.depth+1, "queued", "")
			}
		}
		r.log("INFO", "explore", fmt.Sprintf("已访问 %d 页，待访问 %d 页", visited, len(queue)))
	}
	if visited > 0 && navigationFailures == visited {
		return "navigation_failed", errors.New("本次所有页面均未能完成导航")
	}
	return "completed", nil
}

// Kept separate to avoid network-idle hangs on polling/streaming/WebSockets. The
// observation window is a hard per-page ceiling, even if requests never stop.
func (r *runtimeTask) pageDiagnostic(raw string, d *model.Diagnostic) {
	r.mu.Lock()
	defer r.mu.Unlock()
	if index, ok := r.pagesByKey[observePage(raw).key]; ok {
		r.task.Pages[index].Diagnostic = d
	}
	r.task.Diagnostic = d
	r.revision++
}

func (r *runtimeTask) pageObservation(raw, end string, elapsed time.Duration) {
	r.mu.Lock()
	defer r.mu.Unlock()
	if index, ok := r.pagesByKey[observePage(raw).key]; ok {
		r.task.Pages[index].ObservationEnd = end
		r.task.Pages[index].ObservationMS = elapsed.Milliseconds()
		r.revision++
	}
}
func (r *runtimeTask) lastDocumentHost(fallback string) string {
	r.mu.Lock()
	defer r.mu.Unlock()
	if r.mainDocumentHost != "" {
		return r.mainDocumentHost
	}
	return fallback
}

func waitObservation(ctx context.Context, r *runtimeTask, window, quiet time.Duration, lost <-chan struct{}) (string, error) {
	started := time.Now()
	timer := time.NewTimer(window)
	defer timer.Stop()
	ticker := time.NewTicker(100 * time.Millisecond)
	defer ticker.Stop()
	minimum := min(window, 2*time.Second)
	for {
		select {
		case <-ctx.Done():
			return "interrupted", ctx.Err()
		case <-lost:
			return "interrupted", errors.New("受控浏览器意外退出")
		case <-timer.C:
			return "window", nil
		case <-ticker.C:
			r.mu.Lock()
			last, limit := r.lastRequest, r.limit
			r.mu.Unlock()
			if limit {
				return "request_limit", nil
			}
			if time.Since(started) >= minimum && time.Since(last) >= quiet {
				return "quiet", nil
			}
		}
	}
}
func pause(ctx context.Context, d time.Duration) error {
	t := time.NewTimer(d)
	defer t.Stop()
	select {
	case <-ctx.Done():
		return ctx.Err()
	case <-t.C:
		return nil
	}
}
func (r *runtimeTask) page(raw string, depth int, status, reason string) {
	location := observePage(raw)
	if status == "skipped" {
		location.key = observePage("skipped\x00" + location.display + "\x00" + reason).key
	}
	r.mu.Lock()
	defer r.mu.Unlock()
	if i, ok := r.pagesByKey[location.key]; ok {
		if r.task.Pages[i].Status == "visited" || r.task.Pages[i].Status == "failed" {
			return
		}
		r.task.Pages[i].Status = status
		r.task.Pages[i].Reason = reason
	} else {
		// A long list of skipped links must not crowd actual visits out of
		// the page ledger. Automatic exploration visits at most MaxPages.
		limit := 1000
		if status != "visiting" && status != "visited" && status != "failed" {
			limit -= r.task.Options.MaxPages
		}
		if len(r.task.Pages) >= limit {
			return
		}
		r.pagesByKey[location.key] = len(r.task.Pages)
		r.task.Pages = append(r.task.Pages, model.PageRecord{URL: location.display, Depth: depth, Status: status, Reason: reason})
	}
	if status == "visited" {
		index := r.pagesByKey[location.key]
		record := &r.task.Pages[index]
		if dest := r.task.CurrentPage; dest != "" && dest != record.URL {
			r.pageDestinations[index] = dest
		}
		record.Visits++
		record.FirstVisitedAt = r.rootTab.pageStart
		record.FirstVisitRoute = r.rootTab.routeStart
	}
	if status == "visiting" {
		r.navigation = autoNavigation{}
		r.mainDocumentHost = ""
		r.task.MainStatus, r.task.PageTitle = 0, ""
		r.rootTab.pageStart, r.rootTab.routeStart = time.Time{}, false
		r.task.CurrentPage = location.display
	}
	r.revision++
}
