package storage

import (
	"context"
	"path/filepath"
	"testing"
	"time"

	"github.com/castorice/Castorice-WebRuleAnalyzer/backend/internal/model"
)

func TestBatchHistoryFilteringAndRestart(t *testing.T) {
	path := filepath.Join(t.TempDir(), "data", "history.db")
	store, err := Open(path)
	if err != nil {
		t.Fatal(err)
	}
	task := model.ScanTask{ID: "scan1", TargetURL: "https://example.com", StartedAt: time.Now().UTC(), Status: "running", Options: model.DefaultOptions()}
	requests := []model.NetworkRequest{{TaskID: task.ID, ID: "r1", Time: time.Now().UTC(), Hostname: "example.com", Method: "GET", ResourceType: "Document", StatusCode: 200, State: "finished"}, {TaskID: task.ID, ID: "r2", Time: time.Now().UTC(), Hostname: "api.example.com", Method: "POST", ResourceType: "Fetch", State: "failed"}}
	domains := []model.DomainRecord{{Hostname: "example.com", Kind: "domain", RequestCount: 1, RequestIDs: []string{"r1"}}, {Hostname: "api.example.com", Kind: "domain", RequestCount: 1, RequestIDs: []string{"r2"}}}
	events := []model.Event{{TaskID: task.ID, ID: 1, Message: "actual event"}}
	if err = store.Save(task, requests, domains, events); err != nil {
		t.Fatal(err)
	}
	requests[1].StatusCode = 503
	if err = store.Save(task, requests[1:], nil, events); err != nil {
		t.Fatal(err)
	}
	got, total, err := store.Requests(task.ID, RequestFilter{Method: "POST", Host: "api.", Status: "5", Limit: 1})
	if err != nil || total != 1 || len(got) != 1 || got[0].StatusCode != 503 {
		t.Fatal(got, total, err)
	}
	got, total, err = store.Requests(task.ID, RequestFilter{Offset: 1, Limit: 1})
	if err != nil || total != 2 || len(got) != 1 {
		t.Fatal("pagination", got, total, err)
	}
	logs, err := store.Events(task.ID, 0)
	if err != nil || len(logs) != 1 {
		t.Fatal("idempotent event batch", logs, err)
	}
	if err = store.Close(); err != nil {
		t.Fatal(err)
	}
	store, err = Open(path)
	if err != nil {
		t.Fatal(err)
	}
	defer store.Close()
	saved, err := store.Task(task.ID)
	if err != nil || saved.Status != "failed" || saved.EndReason != "service_interrupted" {
		t.Fatal("interrupted history not recovered", saved, err)
	}
	settings := model.DefaultSettings()
	settings.Theme = "dark"
	settings.Policy = "测试策略"
	if err = store.SaveSettings(settings); err != nil {
		t.Fatal(err)
	}
	loaded, err := store.Settings()
	if err != nil || loaded.Policy != settings.Policy || loaded.Theme != "dark" {
		t.Fatal("settings persistence", loaded, err)
	}
}

func TestCrashRecoveryUpdatesDetailsAndKeepsRetainedEvents(t *testing.T) {
	path := filepath.Join(t.TempDir(), "data", "history.db")
	store, err := Open(path)
	if err != nil {
		t.Fatal(err)
	}
	limit := 2
	task := model.ScanTask{ID: "interrupted", Status: "running", StartedAt: time.Now(), RecordingPaused: true,
		EventRetention: &limit, Pages: []model.PageRecord{{Status: "visited"}, {Status: "visiting"}, {Status: "queued"}}}
	requests := []model.NetworkRequest{
		{TaskID: task.ID, ID: "finished", StatusCode: 200, State: "finished"},
		{TaskID: task.ID, ID: "failed", State: "failed"},
		{TaskID: task.ID, ID: "timeout", State: "timed_out", StatusCode: 200, Failure: "资源超时"},
		{TaskID: task.ID, ID: "pending", State: "pending"},
		{TaskID: task.ID, ID: "responding", StatusCode: 404, State: "responding"},
		{TaskID: task.ID, ID: "open", StatusCode: 101, State: "open"},
	}
	if err := store.Save(task, requests, nil, []model.Event{{ID: 1}, {ID: 2}, {ID: 3}}); err != nil {
		t.Fatal(err)
	}
	if err := store.Close(); err != nil {
		t.Fatal(err)
	}
	store, err = Open(path)
	if err != nil {
		t.Fatal(err)
	}
	defer store.Close()
	saved, err := store.Task(task.ID)
	if err != nil || saved.RecordingPaused || saved.Status != "failed" || saved.EndReason != "service_interrupted" ||
		saved.Summary == nil || *saved.Summary != (model.RequestSummary{
		Responded: 4, HTTPError: 1, ConnectionFailed: 2, TimedOut: 1, Unfinished: 3, VisitedPages: 1, PendingPages: 2,
	}) || saved.Pages[1].Status != "interrupted" || saved.Pages[2].Status != "interrupted" {
		t.Fatalf("recovered task: %+v, %v", saved, err)
	}
	rows, _, err := store.Requests(task.ID, RequestFilter{})
	if err != nil || len(rows) != 6 {
		t.Fatal(rows, err)
	}
	for _, row := range rows {
		if row.ID == "timeout" && row.State == "timed_out" && row.Failure == "资源超时" {
			continue
		}
		if row.ID != "finished" && row.ID != "failed" && (row.State != "interrupted" || row.Failure == "") {
			t.Fatal("unrecovered request", row)
		}
	}
	events, err := store.Events(task.ID, 0)
	if err != nil || len(events) != 2 || events[0].ID != 2 || events[1].ID != 3 {
		t.Fatal("retained log sequence", events, err)
	}
	if err := store.Compact(context.Background()); err != nil {
		t.Fatal(err)
	}
	usage, err := store.Usage(t.Context())
	if err != nil || usage.Bytes <= 0 {
		t.Fatal(usage, err)
	}
	if _, err = store.Task(task.ID); err != nil {
		t.Fatal("compaction lost task", err)
	}
}

func TestLegacyAndNewSortKeys(t *testing.T) {
	path := filepath.Join(t.TempDir(), "data", "sort.db")
	s, err := Open(path)
	if err != nil {
		t.Fatal(err)
	}
	stamps := []string{"2026-01-02T00:00:01Z", "2026-01-02T00:00:01.1Z", "2026-01-02T00:00:01.1001Z", "2026-01-02T00:00:01.100100000Z", "2026-01-02T01:00:02+01:00"}
	for i, stamp := range stamps {
		id := string(rune('a' + i))
		at, e := time.Parse(time.RFC3339Nano, stamp)
		if e != nil {
			t.Fatal(e)
		}
		task := model.ScanTask{ID: id, Status: "completed", StartedAt: at, TargetURL: "https://example.test"}
		requests := []model.NetworkRequest{{ID: id, TaskID: "a", Time: at}}
		if err = s.Save(task, requests, nil, nil); err != nil {
			t.Fatal(err)
		}
	}
	check := func() {
		tasks, err := s.ListScans(5)
		if err != nil || len(tasks) != 5 {
			t.Fatal(err)
		}
		for i, r := range "edcba" {
			page, e := s.History("", 1, i)
			if e != nil || len(page.Items) != 1 {
				t.Fatal(i, e)
			}
			req, _, e := s.Requests("a", RequestFilter{Offset: i, Limit: 1})
			if e != nil || len(req) != 1 || req[0].ID != string(r) || page.Items[0].ID != string(r) || tasks[i].ID != string(r) {
				t.Fatal(i, e, req, page.Items[0].ID)
			}
		}
	}
	check()
	for i, stamp := range stamps {
		id := string(rune('a' + i))
		if _, err = s.DB.Exec("UPDATE scans SET started=? WHERE id=?", stamp, id); err != nil {
			t.Fatal(err)
		}
		if _, err = s.DB.Exec("UPDATE requests SET time=? WHERE id=?", stamp, id); err != nil {
			t.Fatal(err)
		}
	}
	if _, err = s.DB.Exec("PRAGMA user_version=0"); err != nil {
		t.Fatal(err)
	}
	s.Close()
	s, err = Open(path)
	if err != nil {
		t.Fatal(err)
	}
	defer s.Close()
	check()
}
