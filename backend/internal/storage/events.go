package storage

import (
	"context"
	"fmt"
	"io"
	"time"

	"github.com/castorice/Castorice-WebRuleAnalyzer/backend/internal/model"
)

func (s *Store) TaskExists(ctx context.Context, id string) error {
	var v int
	return s.DB.QueryRowContext(ctx, "SELECT 1 FROM scans WHERE id=?", id).Scan(&v)
}

type EventPage struct {
	Items []model.Event `json:"items"`
	Total int           `json:"total"`
	First int64         `json:"first_id"`
	Last  int64         `json:"last_id"`
}

func (s *Store) EventPage(ctx context.Context, id string, before int64) (EventPage, error) {
	var p EventPage
	if err := s.DB.QueryRowContext(ctx, `SELECT COUNT(*),COALESCE(MIN(id),0),COALESCE(MAX(id),0) FROM events WHERE task_id=?`, id).Scan(&p.Total, &p.First, &p.Last); err != nil {
		return p, err
	}
	if before <= 0 {
		before = p.Last + 1
	}
	items, err := queryJSONContext[model.Event](ctx, s.DB, `SELECT payload FROM (SELECT id,payload FROM events WHERE task_id=? AND id<? ORDER BY id DESC LIMIT 2000) ORDER BY id`, id, before)
	if err == nil && len(items) == 0 {
		err = s.TaskExists(ctx, id)
	}
	p.Items = items
	return p, err
}

// Completed tasks are immutable. Release the SQLite connection between
// batches, including while waiting for a slow download client.
func (s *Store) WriteEvents(ctx context.Context, id string, out io.Writer) error {
	var last int64
	if err := s.DB.QueryRowContext(ctx, `SELECT COALESCE(MAX(id),0) FROM events WHERE task_id=?`, id).Scan(&last); err != nil {
		return err
	}
	for cursor := int64(0); cursor < last; {
		events, err := queryJSONContext[model.Event](ctx, s.DB, `SELECT payload FROM events WHERE task_id=? AND id>? AND id<=? ORDER BY id LIMIT 512`, id, cursor, last)
		if err != nil {
			return err
		}
		if len(events) == 0 {
			return io.ErrUnexpectedEOF
		}
		for _, e := range events {
			if e.ID <= cursor {
				return io.ErrUnexpectedEOF
			}
			if _, err = fmt.Fprintf(out, "%s [%s] %s\n", e.Time.UTC().Format(time.RFC3339Nano), e.Level, e.Message); err != nil {
				return err
			}
			cursor = e.ID
		}
	}
	return s.TaskExists(ctx, id)
}
