package api

import (
	"net/http"
	"net/http/httptest"
	"sync"
	"testing"
	"time"
)

func TestExportBudgetKeepsHealthAndOrdinaryReadsAvailable(t *testing.T) {
	entered := make(chan struct{}, 3)
	release := make(chan struct{})
	var done sync.WaitGroup
	defer func() {
		close(release)
		done.Wait()
	}()
	handler := apiBudgets(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path == "/api/export" {
			entered <- struct{}{}
			<-release
		}
		w.WriteHeader(200)
	}))
	for range 3 {
		done.Go(func() {
			handler.ServeHTTP(httptest.NewRecorder(), httptest.NewRequest(http.MethodPost, "/api/export", nil))
		})
	}
	for range 3 {
		select {
		case <-entered:
		case <-time.After(2 * time.Second):
			t.Fatal("export did not enter")
		}
	}
	for _, test := range []struct {
		path string
		code int
	}{
		{"/api/export", 503},
		{"/api/rules/categories", 503},
		{"/api/health", 200},
		{"/api/scans/active", 200},
	} {
		w := httptest.NewRecorder()
		handler.ServeHTTP(w, httptest.NewRequest(http.MethodGet, test.path, nil))
		if w.Code != test.code {
			t.Fatalf("%s: got %d, expected %d", test.path, w.Code, test.code)
		}
	}
}
