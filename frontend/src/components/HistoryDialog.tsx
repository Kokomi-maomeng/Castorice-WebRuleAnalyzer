import { tr } from "../i18n";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import {
  Alert,
  Box,
  Button,
  ButtonBase,
  Checkbox,
  Chip,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  IconButton,
  LinearProgress,
  TablePagination,
  TextField,
  Typography,
} from "@mui/material";
import { CloseRounded, DeleteOutlineRounded } from "@mui/icons-material";
import useRangeSelection from "../hooks/useRangeSelection";
import { moveListFocus, selectAllInList } from "../utils/selection";
import type { HistoryDeletion, HistoryPage, ScanTask } from "../types";
import { api } from "../services/api";
import {
  active,
  date,
  errorMessage,
  modeNames,
  statusNames,
  tipText,
} from "../utils/format";
import { scanTargetLabel } from "../utils/scanAddress";
import "../styles/history.css";

const pageSize = 30;
const emptyHistory: HistoryPage = { items: [], total: 0, finished_count: 0 };
type DeletionRequest = { all_finished: true } | { ids: string[] };

interface Props {
  open?: boolean;
  onExited?: () => void;
  onClose: () => void;
  onOpen: (task: ScanTask) => void;
  onDeleted?: (result: HistoryDeletion) => void;
  notify?: (s: string) => void;
}
export default function HistoryDialog(p: Props) {
  const [result, setResult] = useState<{
    history: HistoryPage;
    page: number;
    query: string;
  }>();
  const history = result?.history ?? emptyHistory;
  const [search, setSearch] = useState("");
  const query = search.trim();
  const [page, setPage] = useState(0);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [loading, setLoading] = useState(false);
  const [showProgress, setShowProgress] = useState(false);
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [deletion, setDeletion] = useState<{
    request: DeletionRequest;
    count: number;
  }>();
  const [deletionError, setDeletionError] = useState("");
  const list = useRef<HTMLDivElement>(null);
  const requestedQuery = useRef("");
  const mounted = useRef(true);
  const selectableIDs = history.items
    .filter((task) => !active(task))
    .map((task) => task.id);
  function setRecordsSelected(keys: readonly string[], checked: boolean) {
    setSelected((old) => {
      const updated = new Set(old);
      for (const key of keys) {
        if (checked) updated.add(key);
        else updated.delete(key);
      }
      return updated;
    });
  }
  const select = useRangeSelection({
    keys: selectableIDs,
    scope: `${result?.page ?? 0}:${result?.query ?? ""}`,
    isSelected: (key) => selected.has(key),
    onSelect: setRecordsSelected,
  });

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  useEffect(() => {
    if (p.open === false || confirmOpen) return;
    const controller = new AbortController();
    const { signal } = controller;
    setLoading(true);

    let pending = false;
    let timer: ReturnType<typeof setTimeout>;
    async function fetchHistory() {
      if (pending || signal.aborted || document.hidden) return;
      clearTimeout(timer);
      pending = true;
      requestedQuery.current = query;
      let nextPoll = 5000;
      try {
        const history = await api<HistoryPage>(
          `/scans/history?limit=${pageSize}&offset=${page * pageSize}&q=${encodeURIComponent(query)}`,
          "GET",
          undefined,
          { signal },
        );
        if (signal.aborted) return;
        const lastPage = Math.max(0, Math.ceil(history.total / pageSize) - 1);
        if (history.items.some(active)) nextPoll = 1200;
        if (page > lastPage) setPage(lastPage);
        else {
          setResult({ history, query, page });
          // Only a complete response can invalidate selections on other pages.
          if (!query && history.total === history.items.length) {
            const available = new Set(history.items.map((item) => item.id));
            setSelected((previous) => {
              const remaining = [...previous].filter((id) => available.has(id));
              return remaining.length === previous.size
                ? previous
                : new Set(remaining);
            });
          }
        }
        setError("");
      } catch (e) {
        if (!signal.aborted) setError(errorMessage(e));
      } finally {
        pending = false;
        if (!signal.aborted) {
          setLoading(false);
          timer = setTimeout(fetchHistory, nextPoll);
        }
      }
    }

    // Background refresh keeps the current scroll position and never shows a progress bar.
    window.addEventListener("focus", fetchHistory);
    document.addEventListener("visibilitychange", fetchHistory);
    timer = setTimeout(
      () => void fetchHistory(),
      query === requestedQuery.current ? 0 : 140,
    );
    return () => {
      clearTimeout(timer);
      controller.abort();
      window.removeEventListener("focus", fetchHistory);
      document.removeEventListener("visibilitychange", fetchHistory);
    };
  }, [page, query, p.open, confirmOpen]);
  useEffect(() => {
    if (p.open === false) return;
    setShowProgress(false);
    if (!loading) return;
    const timer = setTimeout(() => setShowProgress(true), 280);
    return () => clearTimeout(timer);
  }, [loading, p.open]);
  useLayoutEffect(() => {
    if (list.current) list.current.scrollTop = 0;
  }, [result?.page, result?.query]);
  function confirmRemoval(request: DeletionRequest, count: number) {
    setDeletion({ request, count });
    setDeletionError("");
    setConfirmOpen(true);
  }
  async function remove() {
    if (!deletion) return;
    setBusy(true);
    setDeletionError("");
    try {
      const result = await api<HistoryDeletion>(
        "/scans",
        "DELETE",
        deletion.request,
      );
      if (!mounted.current) return;
      setConfirmOpen(false);
      setSelected(new Set());
      p.onDeleted?.(result);
      p.notify?.(tr("已删除 {0} 条历史", result.deleted));
    } catch (e) {
      if (mounted.current) setDeletionError(errorMessage(e));
    } finally {
      if (mounted.current) setBusy(false);
    }
  }
  return (
    <>
      <Dialog
        open={p.open ?? true}
        aria-labelledby="history-title"
        fullWidth
        maxWidth="md"
        onClose={busy ? undefined : p.onClose}
        slotProps={{
          paper: { className: "history-paper" },
          transition: { onExited: p.onExited },
        }}
      >
        <DialogTitle
          id="history-heading"
          className="dialog-heading history-title"
        >
          <span id="history-title">{tr("扫描历史")}</span>
          <IconButton
            aria-label={tr("关闭历史")}
            onClick={p.onClose}
            disabled={busy}
            sx={{ ml: "auto" }}
          >
            <CloseRounded />
          </IconButton>
        </DialogTitle>
        <DialogContent dividers className="history-body">
          {error && (
            <Alert severity="error" sx={{ mb: 1 }}>
              {tipText(error)}
            </Alert>
          )}
          <div className="history-toolbar">
            <TextField
              label={tr("搜索历史地址")}
              value={search}
              onChange={(e) => {
                const value = e.target.value;
                setSearch(value);
                if (value.trim() !== query) setPage(0);
              }}
            />
            <Button
              color="error"
              startIcon={<DeleteOutlineRounded />}
              disabled={busy || !(selected.size || history.finished_count)}
              onClick={() =>
                selected.size
                  ? confirmRemoval({ ids: [...selected] }, selected.size)
                  : confirmRemoval(
                      { all_finished: true },
                      history.finished_count,
                    )
              }
            >
              {selected.size
                ? tr("删除所选({0})", selected.size)
                : tr("删除所有记录")}
            </Button>
          </div>
          <div className="history-list-body">
            {showProgress && (
              <LinearProgress className="history-progress" aria-hidden />
            )}
            <div
              ref={list}
              className="history-content scroll-region"
              role="region"
              tabIndex={0}
              aria-label={tr("历史列表")}
              aria-busy={loading}
              onKeyDown={(event) => {
                moveListFocus(event, [
                  ".history-open",
                  ".history-select input:not(:disabled)",
                  ".history-delete:not(:disabled)",
                ]);
                selectAllInList(event, () => {
                  if (!busy && !loading)
                    setRecordsSelected(selectableIDs, true);
                });
              }}
            >
              <div className="history-results">
                {history.items.map((t) => {
                  const host = scanTargetLabel(t.target_url);
                  const completed = t.status === "completed";
                  const selectable = !active(t) && !busy;
                  return (
                    <Box
                      className="history-record"
                      key={t.id}
                      sx={{
                        border: 1,
                        borderColor: "divider",
                        backgroundColor: selected.has(t.id)
                          ? "action.selected"
                          : "transparent",
                      }}
                    >
                      <Checkbox
                        className="history-select history-row-action"
                        disabled={!selectable}
                        checked={selected.has(t.id)}
                        slotProps={{
                          input: { "aria-label": tr("选择历史 {0}", host) },
                        }}
                        onClick={(event) => {
                          if (selectable) {
                            event.currentTarget
                              .querySelector("input")
                              ?.focus({ preventScroll: true });
                            select(t.id, event.shiftKey);
                          }
                        }}
                      />
                      <ButtonBase
                        className="history-open"
                        aria-label={tr("打开历史 {0}", host)}
                        aria-describedby={`history-details-${t.id}`}
                        disabled={busy || p.open === false}
                        sx={{ "&:hover": { backgroundColor: "action.hover" } }}
                        onClick={(event) => {
                          if (
                            event.ctrlKey ||
                            event.metaKey ||
                            event.shiftKey
                          ) {
                            event.currentTarget.focus({ preventScroll: true });
                            if (selectable) select(t.id, event.shiftKey);
                          } else p.onOpen(t);
                        }}
                      >
                        <Typography component="span" className="history-host">
                          {host}
                        </Typography>
                        <span
                          id={`history-details-${t.id}`}
                          className="history-details"
                        >
                          <Chip
                            component="span"
                            label={
                              t.status === "running" && t.recording_paused
                                ? tr("记录已暂停")
                                : statusNames[t.status] || t.status
                            }
                            color={completed ? "primary" : "default"}
                            variant={completed ? "filled" : "outlined"}
                          />
                          <Typography
                            component="time"
                            dateTime={t.started_at}
                            variant="caption"
                            color="text.secondary"
                          >
                            {date(t.started_at)}
                          </Typography>
                          <Typography variant="caption" color="text.secondary">
                            {tr(
                              "{0} · {1} 个域名 · {2} 条请求",
                              modeNames[t.options.mode],
                              t.domain_count,
                              t.request_count,
                            )}
                            {t.summary?.timed_out
                              ? tr(" · {0} 条超时", t.summary.timed_out)
                              : ""}
                          </Typography>
                        </span>
                      </ButtonBase>
                      <IconButton
                        className="history-delete history-row-action"
                        aria-label={tr("删除历史 {0}", host)}
                        disabled={!selectable}
                        onClick={() => confirmRemoval({ ids: [t.id] }, 1)}
                      >
                        <DeleteOutlineRounded />
                      </IconButton>
                    </Box>
                  );
                })}
                {result && !history.items.length && (
                  <Typography color="text.secondary" className="history-empty">
                    {result.query ? tr("没有匹配的历史") : tr("还没有扫描历史")}
                  </Typography>
                )}
              </div>
            </div>
          </div>
        </DialogContent>
        <Box className="history-footer">
          <Typography
            variant="caption"
            color="text.secondary"
            aria-live="polite"
          >
            {tr(
              "共 {0} 条匹配 · {1} 条已结束",
              history.total,
              history.finished_count,
            )}
          </Typography>
          <TablePagination
            component="div"
            getItemAriaLabel={(type) =>
              type === "previous"
                ? tr("上一页历史")
                : type === "next"
                  ? tr("下一页历史")
                  : type === "first"
                    ? tr("首页历史")
                    : tr("末页历史")
            }
            count={history.total}
            page={result?.page ?? 0}
            rowsPerPage={pageSize}
            rowsPerPageOptions={[pageSize]}
            onPageChange={(_, value) => setPage(value)}
            labelDisplayedRows={({ from, to, count }) =>
              `${from}–${to} / ${count}`
            }
          />
        </Box>
      </Dialog>
      <Dialog
        open={confirmOpen}
        onClose={busy ? undefined : () => setConfirmOpen(false)}
        maxWidth="xs"
        fullWidth
      >
        <DialogTitle>{tr("确认删除历史")}</DialogTitle>
        <DialogContent>
          <Typography>
            {deletion &&
              ("all_finished" in deletion.request
                ? tr(
                    "将永久删除全部已结束的 {0} 条扫描记录及关联请求、域名和日志",
                    deletion.count,
                  )
                : tr(
                    "将永久删除所选的 {0} 条扫描记录及关联请求、域名和日志",
                    deletion.count,
                  ))}
          </Typography>
          <Typography color="text.secondary" sx={{ mt: 1 }}>
            {tr("正在运行的任务、规则缓存、设置及已导出文件保留")}
          </Typography>
          {deletionError && (
            <Alert severity="error" sx={{ mt: 1 }}>
              {tipText(deletionError)}
            </Alert>
          )}
        </DialogContent>
        <DialogActions>
          <Button disabled={busy} onClick={() => setConfirmOpen(false)}>
            {tr("取消")}
          </Button>
          <Button
            color="error"
            variant="contained"
            disabled={busy}
            onClick={() => void remove()}
          >
            {busy ? tr("正在删除…") : tr("确认删除")}
          </Button>
        </DialogActions>
      </Dialog>
    </>
  );
}
