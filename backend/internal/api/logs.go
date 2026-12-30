package api

import (
	"bufio"
	"io"
	"net/http"
	"strconv"
)

// Historical reads wait until the terminal batch is committed.
func (s *Server) logsReady(w http.ResponseWriter, r *http.Request) bool {
	t, err := s.Store.Task(r.PathValue("id"))
	if handleError(w, err) {
		return false
	}
	if t.Active() {
		fail(w, 409, "logs_pending", "任务结束后可读取保留日志")
		return false
	}
	return true
}

func (s *Server) logPage(w http.ResponseWriter, r *http.Request) {
	if !s.logsReady(w, r) {
		return
	}
	before, err := strconv.ParseInt(r.URL.Query().Get("before"), 10, 64)
	if r.URL.Query().Has("before") && (err != nil || before < 0) {
		fail(w, 400, "invalid_cursor", "日志游标无效")
		return
	}
	page, err := s.Store.EventPage(r.Context(), r.PathValue("id"), before)
	if !handleError(w, err) {
		respond(w, 200, page)
	}
}

func (s *Server) downloadLogs(w http.ResponseWriter, r *http.Request) {
	if !s.logsReady(w, r) {
		return
	}
	write := func(out io.Writer) error {
		buf := bufio.NewWriterSize(out, 64*1024)
		if err := s.Store.WriteEvents(r.Context(), r.PathValue("id"), buf); err != nil {
			return err
		}
		return buf.Flush()
	}
	if r.Method == http.MethodPost {
		if s.SaveLogs == nil {
			fail(w, 404, "not_desktop", "此接口仅在桌面模式启用")
			return
		}
		path, err := s.SaveLogs(write)
		if !handleError(w, err) {
			respond(w, 200, map[string]string{"path": path})
		}
		return
	}
	w.Header().Set("Content-Type", "text/plain; charset=utf-8")
	w.Header().Set("Content-Disposition", `attachment; filename="Castorice-logs.txt"`)
	if err := write(w); err != nil {
		panic(http.ErrAbortHandler)
	}
}
