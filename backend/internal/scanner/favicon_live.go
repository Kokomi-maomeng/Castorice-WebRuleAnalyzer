package scanner

import (
	"bytes"
	"context"
	"encoding/base64"
	"encoding/json"
	"encoding/xml"
	"image/png"
	"io"
	"net/http"
	"net/url"
	"slices"
	"strings"
	"time"

	"github.com/castorice/Castorice-WebRuleAnalyzer/backend/internal/model"
	"github.com/castorice/Castorice-WebRuleAnalyzer/backend/internal/security"
	"github.com/chromedp/cdproto/audits"
	"github.com/chromedp/cdproto/cdp"
	"github.com/chromedp/cdproto/network"
	"github.com/chromedp/cdproto/page"
	"github.com/chromedp/chromedp"
)

// Icons are a best-effort display overlay. Only the normal recorder changes
// requests, domain counts, navigation, limits and the idle/observation clocks.
// The overlay is attached to a copy on read, never to the persisted task.
type liveIcons struct {
	queue  chan iconCandidate
	pages  map[string]int
	images []string
	size   int
}
type iconCandidate struct {
	tab      *scanTab
	address  string
	resource string
	request  network.RequestID
	svg      bool
}
type iconReader func(context.Context, network.RequestID, bool) ([]byte, error)

func iconPage(raw string) string {
	key, _, _ := strings.Cut(raw, "#")
	return key
}

func (r *runtimeTask) startLiveIcons(ctx context.Context, session scanBrowser) context.CancelFunc {
	u, err := url.Parse(session.endpoint)
	if err != nil || u.Scheme != "ws" || u.Hostname() != "127.0.0.1" || u.Port() == "" || !devToolsPath.MatchString(u.Path) {
		return func() {}
	}
	// Use exactly the loopback port of the already attached, disposable browser.
	// No proxy, redirects, network lookup, or request to an icon URL.
	address := "http://" + u.Host + "/json/list"
	target := chromedp.FromContext(session.tab).Target
	ctx, cancel := context.WithCancel(ctx)
	live := &liveIcons{queue: make(chan iconCandidate, 16), pages: make(map[string]int)}
	r.mu.Lock()
	r.live = live
	r.rootTab.iconTarget = string(target.TargetID)
	r.rootTab.readIcon = func(ctx context.Context, id network.RequestID, svg bool) ([]byte, error) {
		if svg {
			data, err := cdp.Call(ctx, target, network.GetResponseBody, network.GetResponseBodyParams{RequestID: id})
			return data.Body, err
		}
		data, err := cdp.Call(ctx, target, audits.GetEncodedResponse, audits.GetEncodedResponseParams{RequestID: id, Encoding: audits.GetEncodedResponseEncodingPng})
		return data.Body, err
	}
	r.mu.Unlock()
	go live.run(ctx, r, address)
	return cancel
}

// Called with the recorder lock. Never perform I/O on the event thread.
func (r *runtimeTask) observeIcon(tab *scanTab, ev any) {
	if r.live == nil || tab.readIcon == nil {
		return
	}
	if r.task.RecordingPaused || r.pageLimit || r.limit {
		tab.pendingIcons = nil
		return
	}
	var candidate iconCandidate
	switch e := ev.(type) {
	case *network.EventResponseReceived:
		res := e.Response
		if e.Type != network.ResourceTypeOther || res == nil || res.Status != 200 || len(tab.pendingIcons) >= 8 || len(res.URL) > 8192 {
			return
		}
		if key, tracked := tab.active[e.RequestID]; !tracked || r.requests[key].Method != "GET" {
			return
		}
		if !strings.HasPrefix(res.URL, "https://") && !strings.HasPrefix(res.URL, "http://") {
			return
		}
		mime := strings.ToLower(res.MimeType)
		switch mime {
		case "image/png", "image/x-icon", "image/vnd.microsoft.icon", "image/ico", "image/jpeg", "image/webp", "image/gif", "image/svg+xml", "image/avif":
		default:
			return
		}
		if tab.pendingIcons == nil {
			tab.pendingIcons = make(map[network.RequestID]iconCandidate)
		}
		tab.pendingIcons[e.RequestID] = iconCandidate{tab: tab, resource: res.URL, request: e.RequestID, svg: mime == "image/svg+xml"}
		return
	case *network.EventLoadingFailed:
		delete(tab.pendingIcons, e.RequestID)
		return
	case *network.EventLoadingFinished:
		var ok bool
		candidate, ok = tab.pendingIcons[e.RequestID]
		delete(tab.pendingIcons, e.RequestID)
		if !ok || e.EncodedDataLength > 128<<10 {
			return
		}
	case *page.EventFrameNavigated:
		if e.Frame.ID != tab.mainFrame {
			return
		}
		candidate.tab = tab
	case *page.EventNavigatedWithinDocument:
		if e.FrameID != tab.mainFrame {
			return
		}
		candidate.tab = tab
	default:
		return
	}
	candidate.address = r.task.CurrentPage
	if r.task.Options.Mode == "interactive" {
		candidate.address = tab.pageRoute.display
		if candidate.address == "" {
			candidate.address = tab.pageURL.display
		}
	}
	candidate.address = iconPage(candidate.address)
	if candidate.address == "" {
		return
	}
	select {
	case r.live.queue <- candidate:
	default: // A busy tab must never stall collection.
	}
}

type iconTabInfo struct {
	ID         string
	Type       string
	URL        string
	FaviconURL string
}

func iconTabs(ctx context.Context, transport *http.Transport, address string) []iconTabInfo {
	ctx, cancel := context.WithTimeout(ctx, 350*time.Millisecond)
	defer cancel()
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, address, nil)
	if err != nil {
		return nil
	}
	response, err := transport.RoundTrip(req)
	if err != nil {
		return nil
	}
	defer response.Body.Close()
	var tabs []iconTabInfo
	if response.StatusCode != http.StatusOK || json.NewDecoder(io.LimitReader(response.Body, 256<<10)).Decode(&tabs) != nil {
		return nil
	}
	return tabs
}

func (live *liveIcons) run(ctx context.Context, r *runtimeTask, address string) {
	transport := &http.Transport{MaxResponseHeaderBytes: 16 << 10, DisableKeepAlives: true}
	defer transport.CloseIdleConnections()
	sources := make(map[string]int)
	for {
		var first iconCandidate
		select {
		case <-ctx.Done():
			return
		case first = <-live.queue:
		}
		// Let the browser decode and select its tab icon before checking the URL.
		select {
		case <-ctx.Done():
			return
		case <-time.After(125 * time.Millisecond):
		}
		batch := []iconCandidate{first}
		for n := len(live.queue); n > 0; n-- {
			batch = append(batch, <-live.queue)
		}
		tabs := iconTabs(ctx, transport, address)
		for _, job := range batch {
			if ctx.Err() != nil {
				return
			}
			for _, t := range tabs {
				if t.ID != job.tab.iconTarget || t.Type != "page" || iconPage(security.RedactPageURL(t.URL)) != job.address {
					continue
				}
				if t.FaviconURL != "" && (job.resource == "" || job.resource == t.FaviconURL) {
					live.resolve(ctx, r, job, t.FaviconURL, sources)
				}
				break
			}
		}
	}
}

func (live *liveIcons) resolve(ctx context.Context, r *runtimeTask, job iconCandidate, iconURL string, sources map[string]int) {
	r.mu.Lock()
	valid := !r.recordingFinished && !r.task.RecordingPaused && !job.tab.closed
	r.mu.Unlock()
	if !valid {
		return
	}
	id := sources[iconURL]
	var image string
	if id == 0 {
		if live.size >= 96<<10 {
			return
		}
		if job.request != "" {
			timeout, done := context.WithTimeout(ctx, 500*time.Millisecond)
			data, err := job.tab.readIcon(timeout, job.request, job.svg)
			done()
			if err != nil {
				return
			}
			image = liveIconData(data, job.svg)
		} else if strings.HasPrefix(iconURL, "data:image/") {
			image = inlineIcon(iconURL)
		}
		if image == "" {
			return
		}
	}
	r.mu.Lock()
	defer r.mu.Unlock()
	if r.recordingFinished || r.task.RecordingPaused || job.tab.closed || ctx.Err() != nil {
		return
	}
	if id == 0 {
		id = slices.Index(live.images, image) + 1
		if id == 0 {
			if live.size+len(image) > 96<<10 {
				return
			}
			live.images = append(live.images, image)
			id = len(live.images)
			live.size += len(image)
		}
		if len(sources) < 256 && len(iconURL) <= 8192 {
			sources[iconURL] = id
		}
	}
	if live.pages[job.address] != id && len(live.pages) < 1000 {
		live.pages[job.address] = id
		r.revision++
	}
}

// Only display an image selected by the browser. Chromium converts bitmap
// formats (including ICO) to PNG. SVGs are restricted to small static images
// and are only used in an <img>, never inserted into the document.
func liveIconData(data []byte, svg bool) string {
	if len(data) == 0 || len(data) > 48<<10 {
		return ""
	}
	if svg {
		if !staticIconSVG(data) {
			return ""
		}
		return "svg:" + base64.StdEncoding.EncodeToString(data)
	}
	size, err := png.DecodeConfig(bytes.NewReader(data))
	if err != nil || size.Width > 512 || size.Height > 512 {
		return ""
	}
	return base64.StdEncoding.EncodeToString(data)
}

func inlineIcon(raw string) string {
	header, payload, ok := strings.Cut(raw, ",")
	if !ok || len(payload) > 64<<10 {
		return ""
	}
	mime, _, _ := strings.Cut(header, ";")
	if mime != "data:image/png" && mime != "data:image/svg+xml" {
		return ""
	}
	var data []byte
	var err error
	if strings.HasSuffix(header, ";base64") {
		data, err = base64.StdEncoding.DecodeString(payload)
	} else {
		var text string
		text, err = url.PathUnescape(payload)
		data = []byte(text)
	}
	if err != nil {
		return ""
	}
	return liveIconData(data, mime == "data:image/svg+xml")
}

func staticIconSVG(data []byte) bool {
	decoder := xml.NewDecoder(bytes.NewReader(data))
	depth, count := 0, 0
	for {
		token, err := decoder.Token()
		if err == io.EOF {
			return depth == 0 && count > 0
		}
		if err != nil {
			return false
		}
		switch t := token.(type) {
		case xml.StartElement:
			if depth == 0 && (t.Name.Local != "svg" || count != 0) {
				return false
			}
			depth++
			count++
			if depth > 24 || count > 512 {
				return false
			}
			switch t.Name.Local {
			case "svg", "g", "path", "circle", "rect", "ellipse", "line", "polyline", "polygon", "defs", "linearGradient", "radialGradient", "stop", "clipPath", "title", "desc":
			default:
				return false
			}
			for _, a := range t.Attr {
				key := strings.ToLower(a.Name.Local)
				value := strings.ToLower(a.Value)
				if strings.HasPrefix(key, "on") || key == "href" || strings.Contains(value, "url(") && !strings.HasPrefix(value, "url(#") {
					return false
				}
			}
		case xml.EndElement:
			depth--
		case xml.Directive:
			return false
		case xml.ProcInst:
			if t.Target != "xml" {
				return false
			}
		}
	}
}

func (live *liveIcons) apply(task *model.ScanTask, destinations map[int]string) {
	if live == nil || len(live.images) == 0 || len(task.Favicons) > 0 {
		return
	}
	task.Favicons = slices.Clone(live.images)
	task.CurrentFavicon = live.pages[iconPage(task.CurrentPage)]
	for i := range task.Pages {
		p := &task.Pages[i]
		if p.Visits == 0 && p.Status != "visited" {
			continue
		}
		p.Favicon = live.pages[iconPage(destinations[i])]
		if p.Favicon == 0 {
			p.Favicon = live.pages[iconPage(p.URL)]
		}
	}
}
