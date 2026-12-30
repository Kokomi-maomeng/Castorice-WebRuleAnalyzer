import { tr } from "../i18n";
import {
  createContext,
  useContext,
  useEffect,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { api } from "../services/api";
import type { RuleSource } from "../types";
import { calendarDay, errorMessage } from "../utils/format";

export function sourceAction(source: RuleSource) {
  if (
    !source.category_count ||
    source.status === "cache_invalid" ||
    source.loaded_count < source.category_count
  )
    return "download";
  if (
    !source.archived_on &&
    source.version &&
    source.remote_version &&
    source.remote_version !== source.version
  )
    return "update";
}

export function isDownloaded(source: RuleSource) {
  return source.category_count > 0 && sourceAction(source) !== "download";
}

export function sourceSummary(source: RuleSource) {
  if (source.status === "cache_invalid") return tr("需重新下载");
  if (source.archived_on)
    return calendarDay(source.archived_on) + tr(" 停止维护");
  if (!source.category_count) return tr("未下载");
  if (source.loaded_count < source.category_count) return tr("待补全");
  if (!source.remote_version) return "";
  if (source.remote_version === source.version) return tr("已是当前上游版本");
  // A rewritten branch can point to a different commit with an older timestamp.
  if (
    source.remote_updated_at &&
    source.updated_at &&
    Date.parse(source.remote_updated_at) <= Date.parse(source.updated_at)
  )
    return tr("上游版本已变动");
  return tr("有新版本可下载");
}

type Operation = "check" | "sync";
export type RuleUpdates = ReturnType<typeof useRuleQueue>;
const RuleContext = createContext<RuleUpdates | null>(null);

// The queue belongs to the application, not the lifetime of either dialog.
export function RuleUpdatesProvider({ children }: { children: ReactNode }) {
  const queue = useRuleQueue();
  return <RuleContext.Provider value={queue}>{children}</RuleContext.Provider>;
}

export default function useRuleUpdates() {
  const updates = useContext(RuleContext);
  if (!updates) throw new Error("Missing RuleUpdatesProvider");
  return updates;
}

function useRuleQueue() {
  const [sources, setSources] = useState<RuleSource[]>([]);
  const [revision, setRevision] = useState(0);
  const [pending, setPending] = useState<{
    id: string;
    operation: Operation;
  }>();
  const [failures, setFailures] = useState<Record<string, string>>({});
  const mounted = useRef(false);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  const active = pending?.id || sources.find((s) => s.status === "syncing")?.id;
  const checking = pending?.operation === "check";
  const maintained = sources.filter((s) => !s.archived_on);
  const missing = sources.filter((s) => sourceAction(s) === "download");

  async function run(operation: Operation, targets: RuleSource[]) {
    if (active || !targets.length) return;
    for (const source of targets) {
      if (!mounted.current) return;
      setPending({ id: source.id, operation });
      setFailures((previous) => {
        const next = { ...previous };
        delete next[source.id];
        return next;
      });
      try {
        if (operation === "check") {
          const checked = await api<RuleSource>(
            "/rules/check",
            "POST",
            { source: source.id },
            { timeoutMs: 35_000 },
          );
          if (mounted.current)
            setSources((previous) =>
              previous.map((s) => (s.id === source.id ? checked : s)),
            );
        } else {
          const updated = await api<RuleSource[]>(
            "/rules/sync",
            "POST",
            { source: source.id },
            { timeoutMs: 610_000 },
          );
          if (mounted.current) setSources(updated);
        }
      } catch (error) {
        if (mounted.current)
          setFailures((previous) => ({
            ...previous,
            [source.id]: errorMessage(error),
          }));
      }
    }
    if (mounted.current) {
      setPending(undefined);
      setRevision((value) => value + 1);
    }
  }
  return {
    sources,
    setSources,
    revision,
    active,
    checking,
    pending: !!pending,
    canCheck: maintained.length > 0,
    missing,
    check: () => run("check", maintained),
    download: (items: RuleSource[]) => run("sync", items.filter(sourceAction)),
    error: (source: RuleSource) =>
      source.id === active ? undefined : failures[source.id] || source.error,
    clearErrors: (id?: string) =>
      setFailures((previous) => {
        if (!id) return {};
        const next = { ...previous };
        delete next[id];
        return next;
      }),
  };
}
