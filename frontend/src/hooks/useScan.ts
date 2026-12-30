import { tr } from "../i18n";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { api, APIError } from "../services/api";
import type {
  DomainRecord,
  NetworkRequest,
  RequestFilter,
  ScanTask,
  TaskEvent,
  LogPage,
} from "../types";
import { active, errorMessage } from "../utils/format";

export function useScan(id: string, filter: RequestFilter) {
  const [task, setTask] = useState<ScanTask>();
  const [domains, setDomains] = useState<DomainRecord[]>([]);
  const [requests, setRequests] = useState<NetworkRequest[]>([]);
  const [total, setTotal] = useState(0);
  const [logs, setLogs] = useState<TaskEvent[]>([]);
  const [removed, setRemoved] = useState("");
  const [archive, setArchive] = useState<LogPage>();
  const [connection, setConnection] = useState("");
  const [syncingResults, setSyncingResults] = useState(false);
  const query = new URLSearchParams({
    host: filter.host,
    exact_host: String(!!filter.exactHost),
    method: filter.method,
    type: filter.type,
    status: filter.status,
    offset: String(filter.page * 50),
    limit: "50",
  }).toString();
  const latestQuery = useRef(query);
  latestQuery.current = query;
  const filterChanged = useRef<() => void>(undefined);

  useLayoutEffect(() => {
    setRemoved("");
    setArchive(undefined);
    setLogs([]);
    setDomains([]);
    setRequests([]);
    setTotal(0);
    setTask((current) => (current?.id === id ? current : undefined));
    setConnection("");
    setSyncingResults(false);
    if (!id) return;

    const controller = new AbortController();
    const { signal } = controller;
    const get = <T>(path: string) => api<T>(path, "GET", undefined, { signal });
    const endpoint = `/scans/${id}`;
    // Finished history already carries its final status. Fetch its data without
    // subscribing to live updates or showing a live scan's final sync notice.
    const finishedOnOpen = task?.id === id && !active(task);
    const stream = finishedOnOpen
      ? undefined
      : new EventSource(`/api${endpoint}/events`);
    let cursor = 0;
    let terminal = false;
    let settled = false;
    let retry = false;
    let closed = false;
    let busy = false;
    let queued = false;
    let loadingStatus = false;
    let statusRevision = 0;
    let lastStatusAt = Date.now();
    let fetchedQuery = "";

    function closeStream() {
      if (!closed) {
        closed = true;
        stream?.close();
      }
    }

    function missing(e: unknown) {
      if (signal.aborted || !(e instanceof APIError) || e.status !== 404)
        return false;
      terminal = settled = true;
      retry = queued = false;
      closeStream();
      controller.abort();
      setLogs([]);
      setDomains([]);
      setRequests([]);
      setTotal(0);
      setArchive(undefined);
      setTask(undefined);
      setSyncingResults(false);
      setConnection("");
      setRemoved(id);
      return true;
    }

    async function refresh() {
      if (signal.aborted || busy || !queued) return;
      busy = true;
      queued = false;
      const afterEnd = terminal;
      const requestQuery = latestQuery.current;
      fetchedQuery = requestQuery;
      try {
        const rows = get<{ items: NetworkRequest[]; total: number }>(
          `${endpoint}/requests?${requestQuery}`,
        );
        const [d, l, result] = await Promise.all([
          settled ? undefined : get<DomainRecord[]>(`${endpoint}/domains`),
          settled
            ? undefined
            : afterEnd
              ? get<LogPage>(`${endpoint}/logs/page`)
              : get<TaskEvent[]>(`${endpoint}/logs?after=${cursor}`),
          rows,
        ]);
        if (signal.aborted) return;
        if (d) setDomains(d);
        // Use the final committed page even after a disconnect or pruning.
        if (l && !Array.isArray(l)) {
          cursor = l.last_id;
          setLogs(l.items);
          setArchive(l);
        } else if (l?.length) {
          const gap = cursor > 0 && l[0].id !== cursor + 1;
          cursor = l[l.length - 1].id;
          setLogs((old) => (gap ? l : [...old, ...l].slice(-2000)));
        }
        if (requestQuery === latestQuery.current) {
          setRequests(result.items);
          setTotal(result.total);
          if (afterEnd) {
            settled = true;
            closeStream();
            setSyncingResults(false);
          }
        }
        retry = false;
        setConnection("");
      } catch (e) {
        if (!signal.aborted && !missing(e)) {
          retry = true;
          setConnection(errorMessage(e));
        }
      } finally {
        busy = false;
        if (queued) void refresh();
      }
    }

    function requestRefresh() {
      queued = true;
      void refresh();
    }

    function update(t: ScanTask) {
      if (signal.aborted || terminal) return;
      statusRevision++;
      lastStatusAt = Date.now();
      terminal = !active(t);
      setTask(t);
      setSyncingResults(terminal && !finishedOnOpen);
      requestRefresh();
    }

    async function loadStatus() {
      if (loadingStatus || terminal) return;
      loadingStatus = true;
      const revision = statusRevision;
      try {
        const t = await get<ScanTask>(endpoint);
        if (revision === statusRevision) update(t);
      } catch (e) {
        if (!signal.aborted && !missing(e)) setConnection(errorMessage(e));
      } finally {
        loadingStatus = false;
      }
    }

    if (stream) {
      stream.addEventListener("update", (event) => {
        update(JSON.parse((event as MessageEvent).data) as ScanTask);
      });
      stream.onerror = () => {
        if (!signal.aborted && !terminal)
          setConnection(tr("实时连接中断，正在自动重连并补取任务状态"));
      };
    }
    void loadStatus();
    filterChanged.current = () => {
      if (fetchedQuery && latestQuery.current !== fetchedQuery)
        requestRefresh();
    };
    // A finished task has no live stream. Recheck on return and when
    // the user keeps two windows side by side.
    let lastCheck = Date.now();
    function recheck() {
      if (!settled || signal.aborted || document.hidden || loadingStatus)
        return;
      lastCheck = Date.now();
      loadingStatus = true;
      void get<ScanTask>(endpoint)
        .catch(missing)
        .finally(() => {
          loadingStatus = false;
        });
    }
    window.addEventListener("focus", recheck);
    document.addEventListener("visibilitychange", recheck);
    const fallback = setInterval(() => {
      if (Date.now() - lastCheck >= 15000) recheck();
      if (
        stream?.readyState !== EventSource.OPEN ||
        Date.now() - lastStatusAt >= 5000
      )
        void loadStatus();
      if (retry) requestRefresh();
    }, 3000);
    return () => {
      controller.abort();
      closeStream();
      clearInterval(fallback);
      window.removeEventListener("focus", recheck);
      document.removeEventListener("visibilitychange", recheck);
      filterChanged.current = undefined;
    };
  }, [id]);

  useEffect(() => {
    filterChanged.current?.();
  }, [query]);

  return {
    task,
    setTask,
    domains,
    requests,
    total,
    logs,
    connection,
    archive,
    removed,
    syncingResults,
  };
}
