package scanner

import (
	"crypto/sha256"
	"fmt"
	"net/url"
	"sort"
	"strings"
	"sync"
	"time"

	"github.com/castorice/Castorice-WebRuleAnalyzer/backend/internal/domain"
	"github.com/castorice/Castorice-WebRuleAnalyzer/backend/internal/model"
	"github.com/castorice/Castorice-WebRuleAnalyzer/backend/internal/security"
	"github.com/castorice/Castorice-WebRuleAnalyzer/backend/internal/storage"
	"github.com/chromedp/cdproto/cdp"
	"github.com/chromedp/cdproto/network"
	"github.com/chromedp/cdproto/page"
)

const MaxRequests = 20000
const MaxEvents = 2000

// Request IDs and unfinished navigations belong to one browser target.
// All tab state and the combined task ledger are guarded by runtimeTask.mu.
type scanTab struct {
	closed        bool
	mainStatus    int
	pageStart     time.Time
	routeStart    bool
	mainFrame     cdp.FrameID
	active        map[network.RequestID]string
	pageRequest   network.RequestID
	pageLoader    cdp.LoaderID
	pageURL       observedPage
	pageRoute     observedPage
	pendingRoutes []routeVisits
	iconTarget    string
	readIcon      iconReader
	pendingIcons  map[network.RequestID]iconCandidate
	pageResult    string
}

type runtimeTask struct {
	rootTab           scanTab
	live              *liveIcons
	navigation        autoNavigation
	currentTab        *scanTab
	mainDocumentHost  string
	mu                sync.Mutex
	task              model.ScanTask
	requests          map[string]model.NetworkRequest
	domains           map[string]model.DomainRecord
	starts            map[string]float64
	dirtyRequests     map[string]bool
	dirtyDomains      map[string]bool
	events            []model.Event
	pendingEvents     []model.Event
	sequence          int64
	revision          int64
	lastRequest       time.Time
	limit             bool
	pageLimit         bool
	pageLimitReached  chan struct{}
	pageVersion       uint64
	pagesByKey        map[[sha256.Size]byte]int
	pageDestinations  map[int]string
	pageFailureFor    func(string) *model.Diagnostic
	recordingFinished bool
	statusUntilSaved  string
	cancel            func()
	done              chan struct{}
	flushMu           sync.Mutex
	flushError        error
}

func newRuntime(task model.ScanTask) *runtimeTask {
	return &runtimeTask{
		task: task, requests: map[string]model.NetworkRequest{}, domains: map[string]model.DomainRecord{},
		rootTab:       scanTab{active: map[network.RequestID]string{}, mainStatus: task.MainStatus},
		starts:        map[string]float64{},
		dirtyRequests: map[string]bool{}, dirtyDomains: map[string]bool{},
		lastRequest: time.Now(), done: make(chan struct{}),
		pagesByKey: make(map[[sha256.Size]byte]int), pageDestinations: make(map[int]string),
		pageLimitReached: make(chan struct{}),
	}
}

// The display URL goes to history. The navigation key exists only in memory.
type observedPage struct {
	display string
	key     [sha256.Size]byte
}

func observePage(raw string) observedPage {
	return observedPage{display: security.RedactPageURL(raw), key: sha256.Sum256([]byte(raw))}
}

func (r *runtimeTask) log(level, kind, message string) {
	r.mu.Lock()
	defer r.mu.Unlock()
	r.logLocked(level, kind, message)
}
func (r *runtimeTask) logLocked(level, kind, message string) {
	r.sequence++
	event := model.Event{ID: r.sequence, TaskID: r.task.ID, Time: time.Now().UTC(), Level: level, Kind: kind, Message: security.RedactText(message)}
	r.events = append(r.events, event)
	r.pendingEvents = append(r.pendingEvents, event)
	if len(r.events) > MaxEvents {
		r.events = append([]model.Event{}, r.events[len(r.events)-MaxEvents:]...)
	}
	r.revision++
}
func (r *runtimeTask) snapshot() model.ScanTask {
	r.mu.Lock()
	defer r.mu.Unlock()
	r.task.Summary = r.summaryLocked()
	task := cloneTask(r.task)
	r.live.apply(&task, r.pageDestinations)
	if r.statusUntilSaved != "" {
		task.Status = r.statusUntilSaved
		task.EndReason = ""
		task.EndedAt = nil
	}
	return task
}

func (r *runtimeTask) summaryLocked() *model.RequestSummary {
	s := &model.RequestSummary{}
	for _, req := range r.requests {
		if req.StatusCode > 0 {
			s.Responded++
		}
		if req.StatusCode >= 400 {
			s.HTTPError++
		}
		if req.State == "timed_out" {
			s.TimedOut++
		}
		if req.State == "failed" || req.State == "timed_out" {
			s.ConnectionFailed++
		}
		if req.State == "pending" || req.State == "responding" || req.State == "interrupted" {
			s.Unfinished++
		}
	}
	for _, page := range r.task.Pages {
		s.AddPage(page)
	}
	return s
}
func cloneTask(t model.ScanTask) model.ScanTask {
	t.Pages = append([]model.PageRecord{}, t.Pages...)
	return t
}
func (r *runtimeTask) domainList() []model.DomainRecord {
	r.mu.Lock()
	defer r.mu.Unlock()
	out := []model.DomainRecord{}
	for _, d := range r.domains {
		d.RequestIDs = append([]string{}, d.RequestIDs...)
		d.ResourceTypes = append([]string{}, d.ResourceTypes...)
		out = append(out, d)
	}
	sort.Slice(out, func(i, j int) bool { return out[i].Hostname < out[j].Hostname })
	return out
}

func initiator(i *network.Initiator) string {
	if i == nil {
		return ""
	}
	text := string(i.Type)
	if i.URL != "" {
		text += " · " + security.RedactURL(i.URL)
	}
	return text
}
func monotonic(t *cdp.MonotonicTime) float64 {
	if t == nil {
		return 0
	}
	return t.Time().Sub(*cdp.MonotonicTimeEpoch).Seconds()
}
func wallTime(t *cdp.TimeSinceEpoch) time.Time {
	if t == nil {
		return time.Time{}
	}
	return t.Time().UTC()
}

func (r *runtimeTask) add(tab *scanTab, id network.RequestID, raw, method, resource, source, init string, wall time.Time, mono float64) {
	// A new redirect hop owns this ID. If it cannot be recorded, later events
	// must not be attributed to the previous hop.
	delete(tab.active, id)
	u, err := url.Parse(raw)
	if err != nil || !(u.Scheme == "http" || u.Scheme == "https" || u.Scheme == "ws" || u.Scheme == "wss") {
		return
	}
	host, kind, err := domain.NormalizeHost(u.Hostname())
	if err != nil {
		return
	}
	if len(r.requests) >= MaxRequests {
		r.limit = true
		return
	}
	key := fmt.Sprintf("%s:%d", id, len(r.requests)+1)
	d, exists := r.domains[host]
	if !exists {
		d = model.DomainRecord{Hostname: host, Kind: kind, Registrable: domain.Registrable(host), FirstSeen: wall, ResourceTypes: []string{}, RequestIDs: []string{}, Source: "browser-observed"}
		if kind == "domain" {
			r.task.DomainCount++
		} else {
			r.task.IPCount++
		}
		r.logLocked("INFO", "domain", "首次观察到 "+host)
	}
	d.RequestCount++
	d.RequestIDs = append(d.RequestIDs, key)
	seen := false
	for _, v := range d.ResourceTypes {
		if v == resource {
			seen = true
		}
	}
	if !seen {
		d.ResourceTypes = append(d.ResourceTypes, resource)
	}
	r.domains[host] = d
	r.dirtyDomains[host] = true
	req := model.NetworkRequest{ID: key, CDPID: string(id), TaskID: r.task.ID, Time: wall, Method: method, URL: raw, Hostname: host, HostKind: kind, Scheme: u.Scheme, ResourceType: resource, SourcePage: security.RedactPageURL(source), Initiator: init, State: "pending", FirstDomain: !exists}
	r.requests[key] = req
	tab.active[id] = key
	r.starts[key] = mono
	r.dirtyRequests[key] = true
	r.task.RequestCount = len(r.requests)
	r.lastRequest = time.Now()
	r.revision++
}

func (r *runtimeTask) update(tab *scanTab, id network.RequestID, fn func(*model.NetworkRequest)) {
	key, ok := tab.active[id]
	if !ok {
		return
	}
	req := r.requests[key]
	if req.State == "timed_out" {
		// A late response or cancellation must not erase a recorded deadline.
		return
	}
	fn(&req)
	r.requests[key] = req
	r.dirtyRequests[key] = true
	r.revision++
}
func (r *runtimeTask) finish(tab *scanTab, id network.RequestID, mono float64, state, failure string) {
	key := tab.active[id]
	r.update(tab, id, func(req *model.NetworkRequest) {
		if start := r.starts[key]; start > 0 && mono >= start {
			ms := (mono - start) * 1000
			req.DurationMS = &ms
		}
		req.State = state
		req.Failure = security.RedactText(failure)
	})
}

func (r *runtimeTask) onEvent(ev any) {
	r.onTabEvent(&r.rootTab, ev)
}

func (r *runtimeTask) onTabEvent(tab *scanTab, ev any) {
	r.mu.Lock()
	defer r.mu.Unlock()
	if r.recordingFinished || tab.closed {
		return
	}
	if r.task.Options.Mode == "interactive" && !r.pageLimit {
		r.onInteractiveEvent(tab, ev)
	}
	r.observeIcon(tab, ev)
	switch e := ev.(type) {
	case *network.EventRequestWillBeSent:
		if r.task.Options.Mode != "interactive" && e.Type == network.ResourceTypeDocument && e.FrameID == tab.mainFrame {
			r.navigation = autoNavigation{document: e.RequestID, loader: e.LoaderID}
			r.task.MainStatus = 0
			if u, err := url.Parse(e.Request.URL); err == nil {
				r.mainDocumentHost = u.Hostname()
			}
			// Automatic scans list the requested URL, including the first hop of a redirect.
			if tab.pageStart.IsZero() {
				tab.pageStart = wallTime(e.WallTime)
			}
		}
		if e.RedirectResponse != nil {
			r.response(tab, e.RequestID, e.RedirectResponse)
			r.finish(tab, e.RequestID, monotonic(e.Timestamp), "redirected", "")
		}
		// A late event may complete an existing request but cannot start a
		// new one while the capped tab is closing.
		if r.task.RecordingPaused || r.pageLimit {
			delete(tab.active, e.RequestID)
			return
		}
		r.add(tab, e.RequestID, e.Request.URL+e.Request.URLFragment, e.Request.Method, string(e.Type), e.DocumentURL, initiator(e.Initiator), wallTime(e.WallTime), monotonic(e.Timestamp))
		if r.task.Options.Mode != "interactive" {
			r.navigation.track(e)
		}
	case *network.EventResponseReceived:
		if r.task.Options.Mode != "interactive" && e.RequestID == r.navigation.document && e.Type == network.ResourceTypeDocument && e.FrameID == tab.mainFrame && e.Response != nil {
			r.task.MainStatus = int(e.Response.Status)
			r.task.CurrentPage = security.RedactPageURL(e.Response.URL)
		}
		r.response(tab, e.RequestID, e.Response)
	case *network.EventLoadingFinished:
		delete(r.navigation.assets, e.RequestID)
		r.finish(tab, e.RequestID, monotonic(e.Timestamp), "finished", "")
	case *network.EventLoadingFailed:
		delete(r.navigation.assets, e.RequestID)
		state := "failed"
		if !e.Canceled && security.BrowserTimeout(e.ErrorText) {
			state = "timed_out"
		}
		r.finish(tab, e.RequestID, monotonic(e.Timestamp), state, e.ErrorText)
	case *page.EventFrameNavigated:
		if r.task.Options.Mode != "interactive" && e.Frame.ID == tab.mainFrame {
			r.navigation.committed = e.Frame.LoaderID != "" && e.Frame.LoaderID == r.navigation.loader && e.Frame.UnreachableURL == ""
		}
	case *page.EventNavigatedWithinDocument:
		if r.task.Options.Mode != "interactive" && e.FrameID == tab.mainFrame && tab.pageStart.IsZero() {
			tab.pageStart, tab.routeStart = time.Now().UTC(), true
		}
	case *network.EventWebSocketCreated:
		if !r.task.RecordingPaused && !r.pageLimit {
			source := r.task.CurrentPage
			if r.task.Options.Mode == "interactive" {
				source = tab.pageRoute.display
				if source == "" {
					source = tab.pageURL.display
				}
			}
			r.add(tab, e.RequestID, e.URL, "GET", "WebSocket", source, initiator(e.Initiator), time.Now().UTC(), 0)
		}
	case *network.EventWebSocketWillSendHandshakeRequest:
		r.update(tab, e.RequestID, func(req *model.NetworkRequest) {
			r.starts[req.ID] = monotonic(e.Timestamp)
			req.Time = wallTime(e.WallTime)
		})
	case *network.EventWebSocketHandshakeResponseReceived:
		r.update(tab, e.RequestID, func(req *model.NetworkRequest) {
			req.StatusCode = int(e.Response.Status)
			req.State = "open"
			req.Protocol = "websocket"
			if start := r.starts[req.ID]; start > 0 {
				ms := (monotonic(e.Timestamp) - start) * 1000
				req.DurationMS = &ms
			}
		})
	case *network.EventWebSocketClosed:
		r.update(tab, e.RequestID, func(req *model.NetworkRequest) {
			if req.State != "failed" {
				req.State = "closed"
			}
		})
	case *network.EventWebSocketFrameError:
		r.finish(tab, e.RequestID, monotonic(e.Timestamp), "failed", e.ErrorMessage)
	}
}
func (r *runtimeTask) response(tab *scanTab, id network.RequestID, response *network.Response) {
	if response == nil {
		return
	}
	r.update(tab, id, func(req *model.NetworkRequest) {
		req.StatusCode = int(response.Status)
		req.Protocol = response.Protocol
		req.RemoteIP = response.RemoteIPAddress
		req.State = "responding"
	})
}

func (r *runtimeTask) requestsPage(f storage.RequestFilter) ([]model.NetworkRequest, int) {
	r.mu.Lock()
	defer r.mu.Unlock()
	out := []model.NetworkRequest{}
	host := strings.ToLower(f.Host)
	for _, req := range r.requests {
		if host != "" && (f.ExactHost && req.Hostname != host || !f.ExactHost && !strings.Contains(req.Hostname, host)) ||
			f.Method != "" && req.Method != f.Method || f.Type != "" && req.ResourceType != f.Type {
			continue
		}
		if f.Status == "failed" {
			if req.State != "failed" && req.State != "timed_out" {
				continue
			}
		} else if f.Status == "timed_out" {
			if req.State != "timed_out" {
				continue
			}
		} else if f.Status != "" && !strings.HasPrefix(fmt.Sprint(req.StatusCode), f.Status) {
			continue
		}
		out = append(out, req)
	}
	sort.Slice(out, func(i, j int) bool {
		if out[i].Time.Equal(out[j].Time) {
			return out[i].ID > out[j].ID
		}
		return out[i].Time.After(out[j].Time)
	})
	total := len(out)
	offset := min(f.Offset, total)
	end := min(total, offset+f.Limit)
	return out[offset:end], total
}
