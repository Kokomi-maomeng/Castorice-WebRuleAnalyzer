import { useEffect, useRef, useState } from "react";
import { tr } from "../i18n";
import { api } from "../services/api";
import { errorMessage } from "../utils/format";
import type { LogPage } from "../types";

export function useLogArchive(
  id: string | undefined,
  latest: LogPage | undefined,
  notify: (text: string) => void,
) {
  const [page, setPage] = useState<LogPage>();
  const [history, setHistory] = useState<number[]>([]);
  const [busy, setBusy] = useState(false);
  const controller = useRef<AbortController>(undefined);
  const visible = page ?? latest;
  useEffect(() => {
    setPage(undefined);
    setHistory([]);
    setBusy(false);
    return () => controller.current?.abort();
  }, [id, latest]);
  async function run(work: (signal: AbortSignal) => Promise<void>) {
    if (!id || busy) return;
    controller.current?.abort();
    const request = new AbortController();
    controller.current = request;
    setBusy(true);
    try {
      await work(request.signal);
    } catch (e) {
      if (!request.signal.aborted) notify(errorMessage(e));
    } finally {
      if (!request.signal.aborted) setBusy(false);
    }
  }
  function go(cursors: number[]) {
    if (!cursors.length) {
      setPage(undefined);
      setHistory([]);
      return;
    }
    void run(async (signal) => {
      const result = await api<LogPage>(
        `/scans/${id}/logs/page?before=${cursors.at(-1)}`,
        "GET",
        undefined,
        { signal },
      );
      if (!signal.aborted) {
        setPage(result);
        setHistory(cursors);
      }
    });
  }
  function save() {
    void run(async (signal) => {
      if (window.castoriceDesktop) {
        const { path } = await api<{ path: string }>(
          `/scans/${id}/logs/save`,
          "POST",
          undefined,
          { signal, timeoutMs: 120000 },
        );
        if (!signal.aborted) notify(tr("已保存至 {0}", path));
      } else {
        const link = document.createElement("a");
        link.href = `/api/scans/${id}/logs/download`;
        link.download = "Castorice-logs.txt";
        link.click();
      }
    });
  }
  const first = visible?.items[0]?.id;
  return {
    busy,
    visible,
    save,
    canBack: !!(first && visible && first > visible.first_id),
    canForward: !!history.length,
    back: () => first && go([...history, first]),
    forward: () => go(history.slice(0, -1)),
  };
}
