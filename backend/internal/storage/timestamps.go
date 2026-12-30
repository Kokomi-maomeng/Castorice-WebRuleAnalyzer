package storage

import "time"

// Only the indexed sort keys change. The JSON payload retains its original
// timestamp and timezone for API clients.
const sortLayout = "2006-01-02T15:04:05.000000000Z"

func sortTime(t time.Time) string { return t.UTC().Format(sortLayout) }

func (s *Store) normalizeSortTimes() error {
	tx, err := s.DB.Begin()
	if err != nil {
		return err
	}
	defer tx.Rollback()
	var version int
	if err = tx.QueryRow("PRAGMA user_version").Scan(&version); err != nil || version >= 1 {
		return err
	}
	for _, spec := range []struct{ table, col string }{{"scans", "started"}, {"requests", "time"}} {
		var after int64
		type row struct {
			id    int64
			value string
		}
		for {
			rows, err := tx.Query("SELECT rowid,"+spec.col+" FROM "+spec.table+" WHERE rowid>? ORDER BY rowid LIMIT 1024", after)
			if err != nil {
				return err
			}
			batch := make([]row, 0, 1024)
			for rows.Next() {
				var r row
				if err = rows.Scan(&r.id, &r.value); err != nil {
					rows.Close()
					return err
				}
				batch = append(batch, r)
			}
			if err = rows.Err(); err != nil {
				return err
			}
			if err = rows.Close(); err != nil {
				return err
			}
			for _, r := range batch {
				after = r.id
				stamp, err := time.Parse(time.RFC3339Nano, r.value)
				// Unrelated legacy rows with unreadable metadata must not prevent boot.
				if err != nil || sortTime(stamp) == r.value {
					continue
				}
				if _, err = tx.Exec("UPDATE "+spec.table+" SET "+spec.col+"=? WHERE rowid=?", sortTime(stamp), r.id); err != nil {
					return err
				}
			}
			if len(batch) < 1024 {
				break
			}
		}
	}
	if _, err = tx.Exec("PRAGMA user_version=1"); err != nil {
		return err
	}
	return tx.Commit()
}
