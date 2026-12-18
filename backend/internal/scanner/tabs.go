package scanner

import (
	"context"
	"errors"
	"time"

	"github.com/chromedp/cdproto"
	"github.com/chromedp/cdproto/cdp"
	"github.com/chromedp/cdproto/network"
	"github.com/chromedp/cdproto/target"
	"github.com/chromedp/chromedp"
)

// chromedp owns the original tab. Newly opened pages can start with no
// execution context (notably noopener links). Use their auto-attached CDP
// sessions directly so no script evaluation has to finish before resuming.
type interactiveTabs struct {
	conn       *chromedp.Conn
	closedLast bool
	done       chan struct{}
}

func listenInteractiveTabs(ctx context.Context, r *runtimeTask, endpoint string) (*interactiveTabs, error) {
	setup, cancel := context.WithTimeout(ctx, 3*time.Second)
	defer cancel()
	conn, err := chromedp.DialContext(setup, endpoint)
	if err != nil {
		return nil, err
	}
	t := &interactiveTabs{conn: conn, done: make(chan struct{})}
	ready := make(chan error, 1)
	go t.listen(ctx, r, chromedp.FromContext(ctx).Target.TargetID, ready)
	select {
	case err = <-ready:
	case <-setup.Done():
		err = setup.Err()
	}
	if err != nil {
		t.close()
		return nil, err
	}
	return t, nil
}

func (t *interactiveTabs) close() {
	t.conn.Close()
	<-t.done
}

func (t *interactiveTabs) listen(ctx context.Context, r *runtimeTask, root target.ID, ready chan<- error) {
	tabs := map[target.SessionID]*scanTab{}
	defer func() {
		r.mu.Lock()
		for _, tab := range tabs {
			r.finishInteractiveDocument(tab, nil, true)
		}
		r.mu.Unlock()
		if ready != nil {
			ready <- errors.New("无法启用标签页监听")
		}
		close(t.done)
	}()
	// This endpoint belongs to the isolated profile for the current task.
	// Only page targets are eligible. Never attach to workers or browser UI.
	params := []byte(`{"autoAttach":true,"waitForDebuggerOnStart":true,"flatten":true,"filter":[{"type":"page"},{"exclude":true}]}`)
	seq := int64(1)
	if err := t.conn.Write(ctx, &cdproto.Message{ID: seq, Method: cdproto.CommandTargetSetAutoAttach, Params: params}); err != nil {
		return
	}
	for ctx.Err() == nil {
		var msg cdproto.Message
		if err := t.conn.Read(ctx, &msg); err != nil {
			return
		}
		if msg.ID != 0 {
			if msg.ID == 1 {
				if msg.Error != nil {
					return
				}
				ready <- nil
				ready = nil
			} else if msg.Error != nil && tabs[msg.SessionID] != nil {
				r.log("WARN", "interactive", "新标签页的浏览器监听未完全启用")
			}
			continue
		}
		if msg.SessionID != "" {
			tab := tabs[msg.SessionID]
			if tab == nil || tab == &r.rootTab {
				continue
			}
			// Ignore unrelated payloads, including request headers and response bodies.
			switch msg.Method {
			case cdproto.EventNetworkRequestWillBeSent, cdproto.EventNetworkResponseReceived,
				cdproto.EventNetworkLoadingFailed, cdproto.EventNetworkLoadingFinished,
				cdproto.EventNetworkWebSocketCreated, cdproto.EventNetworkWebSocketClosed,
				cdproto.EventNetworkWebSocketWillSendHandshakeRequest, cdproto.EventNetworkWebSocketHandshakeResponseReceived,
				cdproto.EventNetworkWebSocketFrameError, cdproto.EventPageFrameNavigated, cdproto.EventPageNavigatedWithinDocument:
				if ev, err := cdproto.UnmarshalMessage(&msg, chromedp.DefaultUnmarshalOptions); err == nil {
					r.onTabEvent(tab, ev)
				}
			}
			continue
		}
		ev, err := cdproto.UnmarshalMessage(&msg, chromedp.DefaultUnmarshalOptions)
		if err != nil {
			continue
		}
		switch e := ev.(type) {
		case *target.EventAttachedToTarget:
			info := e.TargetInfo
			if info == nil {
				return
			}
			send := func(method cdproto.MethodType) error {
				seq++
				return t.conn.Write(ctx, &cdproto.Message{ID: seq, SessionID: e.SessionID, Method: method})
			}
			if info.TargetID == root {
				tabs[e.SessionID] = &r.rootTab
			} else if info.Type == "page" && info.Subtype == "" {
				tabs[e.SessionID] = &scanTab{active: make(map[network.RequestID]string), mainFrame: cdp.FrameID(info.TargetID)}
				if send(cdproto.CommandNetworkEnable) != nil || send(cdproto.CommandPageEnable) != nil {
					return
				}
			}
			if e.WaitingForDebugger && send(cdproto.CommandRuntimeRunIfWaitingForDebugger) != nil {
				return
			}
		case *target.EventDetachedFromTarget:
			tab := tabs[e.SessionID]
			if tab == nil {
				continue
			}
			delete(tabs, e.SessionID)
			r.mu.Lock()
			tab.closed = true
			r.finishInteractiveDocument(tab, nil, true)
			for _, key := range tab.active {
				req := r.requests[key]
				if req.State == "pending" || req.State == "responding" || req.State == "open" {
					req.State, req.Failure = "interrupted", "标签页关闭时尚未完成"
					r.requests[key], r.dirtyRequests[key] = req, true
					r.revision++
				}
			}
			tab.active = nil
			r.mu.Unlock()
			if len(tabs) == 0 {
				t.closedLast = true
				return
			}
		}
	}
}
