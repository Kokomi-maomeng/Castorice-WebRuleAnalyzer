package api

import (
	"context"
	"net/http"
	"strings"
	"time"
)

func apiBudgets(next http.Handler) http.Handler {
	requests := make(chan struct{}, 32)
	expensive := make(chan struct{}, 3)
	streams := make(chan struct{}, 16)
	syncs := make(chan struct{}, 2)
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		path := r.URL.Path
		if !strings.HasPrefix(path, "/api/") || path == "/api/health" {
			next.ServeHTTP(w, r)
			return
		}

		slots, budget := requests, 28*time.Second
		switch {
		case r.Method == http.MethodGet && strings.HasPrefix(path, "/api/scans/") && strings.HasSuffix(path, "/events"):
			slots, budget = streams, 0 // SSE sets a deadline per write.
		case path == "/api/rules/sync":
			slots, budget = syncs, 10*time.Minute+10*time.Second
		case path == "/api/rules/load":
			slots, budget = expensive, 95*time.Second
		case path == "/api/rules/check":
			slots, budget = expensive, 35*time.Second
		case strings.HasSuffix(path, "/logs/download") || strings.HasSuffix(path, "/logs/save"):
			slots, budget = expensive, 110*time.Second
		case path == "/api/storage/compact":
			slots, budget = expensive, 90*time.Second
		case path == "/api/rules/categories" || path == "/api/export":
			slots = expensive
		}
		select {
		case slots <- struct{}{}:
			defer func() { <-slots }()
		default:
			w.Header().Set("Retry-After", "2")
			fail(w, 503, "operation_busy", "服务正在处理其他请求，请稍后重试")
			return
		}
		if budget != 0 {
			ctx, cancel := context.WithTimeout(r.Context(), budget)
			defer cancel()
			control := http.NewResponseController(w)
			if control.SetWriteDeadline(time.Now().Add(budget+5*time.Second)) == nil {
				defer control.SetWriteDeadline(time.Time{})
			}
			r = r.WithContext(ctx)
		}
		next.ServeHTTP(w, r)
	})
}
