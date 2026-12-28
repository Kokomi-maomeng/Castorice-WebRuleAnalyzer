import { tr } from "../i18n";
import { useEffect, useRef, useState } from "react";
import { api } from "../services/api";
import type { ScanTarget } from "../types";
import { matchesScanTarget, scanAddressIssue } from "../utils/scanAddress";

export function useScanAddress(previous?: ScanTarget) {
  const [value, setValue] = useState("");
  const [preparedTarget, setTarget] = useState<ScanTarget>();
  function restoredTarget(raw: string) {
    if (previous && raw.trim().toLowerCase() === previous.host) return previous;
  }
  const target = preparedTarget ?? restoredTarget(value);
  const matchesPrevious =
    !!previous &&
    (target === previous ||
      matchesScanTarget(previous, target?.url ?? value.trim()));
  const [issue, setIssue] = useState<unknown>();
  const [notice, setNotice] = useState<ScanTarget>();
  const removed = [
    notice?.removed_prefix && tr("前缀"),
    notice?.removed_suffix && tr("路径或参数"),
  ].filter(Boolean);
  const timeout = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const pending = useRef<{
    value: string;
    controller: AbortController;
    result: Promise<ScanTarget | undefined>;
  } | null>(null);

  useEffect(
    () => () => {
      pending.current?.controller.abort();
      clearTimeout(timeout.current);
    },
    [],
  );

  function edit(nextValue: string) {
    pending.current?.controller.abort();
    pending.current = null;
    clearTimeout(timeout.current);
    setValue(nextValue);
    setTarget(undefined);
    setIssue(undefined);
    setNotice(undefined);
  }

  function prepare(raw: string, freshlyEdited = false) {
    if (!raw.trim()) return Promise.resolve(undefined);
    if (pending.current?.value === raw) return pending.current.result;
    if (!freshlyEdited && target?.host === raw) return Promise.resolve(target);
    const restored = restoredTarget(raw);
    if (restored) {
      setValue(restored.host);
      return Promise.resolve(restored);
    }
    pending.current?.controller.abort();
    const controller = new AbortController();
    const result = api<ScanTarget>(
      "/scans/target",
      "POST",
      { url: raw },
      {
        signal: controller.signal,
      },
    )
      .then((prepared) => {
        if (controller.signal.aborted) return;
        setTarget(prepared);
        setValue(prepared.host);
        setIssue(undefined);
        if (prepared.removed_prefix || prepared.removed_suffix) {
          clearTimeout(timeout.current);
          setNotice(prepared);
          timeout.current = setTimeout(() => setNotice(undefined), 3000);
        }
        return prepared;
      })
      .catch((error) => {
        if (!controller.signal.aborted) setIssue(error);
        return undefined;
      })
      .finally(() => {
        if (pending.current?.controller === controller) pending.current = null;
      });
    pending.current = { value: raw, controller, result };
    return result;
  }

  return {
    value,
    target,
    matchesPrevious,
    issue: issue ? scanAddressIssue(issue) : "",
    notice: removed.length ? tr("已自动清除{0}", removed.join(tr("、"))) : "",
    edit,
    prepare,
    setIssue,
  };
}
