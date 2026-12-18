package storage

import (
	"context"
	"errors"
	"os"
	"time"

	"github.com/castorice/Castorice-WebRuleAnalyzer/backend/internal/model"
)

func (s *Store) recoverInterrupted() error {
	ctx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
	defer cancel()
	tasks, err := queryJSONContext[model.ScanTask](ctx, s.DB, `SELECT payload FROM scans WHERE status IN ('starting','running','stopping')`)
	if err != nil || len(tasks) == 0 {
		return err
	}
	tx, err := s.DB.BeginTx(ctx, nil)
	if err != nil {
		return err
	}
	defer tx.Rollback()
	now := time.Now().UTC()
	for _, task := range tasks {
		task.Status = "failed"
		task.RecordingPaused = false
		task.EndReason = "service_interrupted"
		task.Error = "上次服务退出，任务已中断"
		task.Diagnostic = &model.Diagnostic{Code: task.EndReason, Stage: "scan", Message: task.Error}
		task.EndedAt = &now
		if _, err := tx.ExecContext(ctx, `UPDATE requests SET state='interrupted',
			payload=json_set(CAST(payload AS TEXT),'$.state','interrupted','$.failure',?)
			WHERE task_id=? AND state IN ('pending','responding','open')`, task.Error, task.ID); err != nil {
			return err
		}
		summary := &model.RequestSummary{}
		if err := tx.QueryRowContext(ctx, `SELECT coalesce(sum(status>0),0),coalesce(sum(status>=400),0),
			coalesce(sum(state IN ('failed','timed_out')),0),coalesce(sum(state='timed_out'),0),
			coalesce(sum(state='interrupted'),0) FROM requests WHERE task_id=?`,
			task.ID).Scan(&summary.Responded, &summary.HTTPError, &summary.ConnectionFailed, &summary.TimedOut, &summary.Unfinished); err != nil {
			return err
		}
		for i := range task.Pages {
			page := &task.Pages[i]
			if page.Status == "queued" || page.Status == "visiting" {
				page.Status, page.Reason = "interrupted", task.Error
			}
			summary.AddPage(*page)
		}
		task.Summary = summary
		if _, err := tx.ExecContext(ctx, `UPDATE scans SET status=?,payload=? WHERE id=?`, task.Status, data(task), task.ID); err != nil {
			return err
		}
	}
	return tx.Commit()
}

func (s *Store) Usage(ctx context.Context) (model.StorageUsage, error) {
	var usage model.StorageUsage
	for _, suffix := range []string{"", "-wal", "-shm"} {
		info, err := os.Stat(s.path + suffix)
		if err != nil {
			if suffix != "" && errors.Is(err, os.ErrNotExist) {
				continue
			}
			return usage, err
		}
		usage.Bytes += info.Size()
	}
	err := s.DB.QueryRowContext(ctx, `SELECT (SELECT page_size FROM pragma_page_size) *
		(SELECT freelist_count FROM pragma_freelist_count)`).Scan(&usage.ReclaimableBytes)
	return usage, err
}

func (s *Store) Compact(ctx context.Context) error {
	if _, err := s.DB.ExecContext(ctx, `PRAGMA wal_checkpoint(TRUNCATE)`); err != nil {
		return err
	}
	if _, err := s.DB.ExecContext(ctx, `VACUUM`); err != nil {
		return err
	}
	_, err := s.DB.ExecContext(ctx, `PRAGMA wal_checkpoint(TRUNCATE)`)
	return err
}
