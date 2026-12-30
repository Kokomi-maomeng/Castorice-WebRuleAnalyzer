import { useLayoutEffect, useRef, useState } from "react";
import { api, copy } from "../services/api";
import { tr } from "../i18n";
import { errorMessage } from "../utils/format";
import type { ExportJob, ExportResult } from "../types";

interface Options {
  job: ExportJob;
  key: string;
  result?: ExportResult;
  draft?: string;
  open: boolean;
  notify: (message: string) => void;
  failed: (err: unknown) => void;
}

// Preserve user activation. A rejected version check never yields clipboard data.
async function writeVerified(content: Promise<string>) {
  if (typeof ClipboardItem === "function" && navigator.clipboard?.write) {
    const blob = content.then(
      (text) => new Blob([text], { type: "text/plain" }),
    );
    try {
      await navigator.clipboard.write([
        new ClipboardItem({ "text/plain": blob }),
      ]);
      return;
    } catch {
      // Some browsers expose ClipboardItem without accepting promised values.
      await blob;
    }
  }
  await copy(await content);
}

export function useVerifiedExport({
  job,
  key,
  result,
  draft,
  open,
  notify,
  failed,
}: Options) {
  const active = useRef<AbortController>(undefined);
  const [verifying, setVerifying] = useState(false);
  const [verifiedCopy, setVerified] = useState<string>();
  useLayoutEffect(() => {
    function invalidate() {
      active.current?.abort();
      active.current = undefined;
      setVerified(undefined);
      setVerifying(false);
    }
    invalidate();
    const hidden = () => {
      if (document.hidden) invalidate();
    };
    window.addEventListener("blur", invalidate);
    document.addEventListener("visibilitychange", hidden);
    return () => {
      active.current?.abort();
      window.removeEventListener("blur", invalidate);
      document.removeEventListener("visibilitychange", hidden);
    };
  }, [key, draft, open]);
  function withFreshResult(
    action: (current: ExportResult) => Promise<unknown>,
    copyError?: (e: unknown) => void,
  ) {
    if (!open || !result || active.current) return;
    if (job.mode === "observed") {
      void action(result).catch((e) => notify(errorMessage(e)));
      return;
    }
    const controller = new AbortController();
    active.current = controller;
    setVerifying(true);
    const { signal } = controller;
    const check = api<ExportResult>("/export", "POST", job, { signal }).then(
      (current) => {
        signal.throwIfAborted();
        if (verifiedCopy !== undefined && current.content !== verifiedCopy)
          throw new Error(tr("规则已更新，请等待预览重新计算后再导出"));
        return current;
      },
    );
    const operation = copyError
      ? writeVerified(check.then((current) => draft ?? current.content))
      : check.then(action);
    void operation
      .then(() => {
        if (copyError && !signal.aborted) notify(tr("完整规则已复制"));
      })
      .catch(async (e) => {
        const valid = await check.then(
          () => true,
          () => false,
        );
        if (signal.aborted) return;
        if (!valid) {
          setVerified(undefined);
          failed(e);
        } else if (copyError) copyError(e);
        else notify(errorMessage(e));
      })
      .finally(() => {
        if (active.current === controller) {
          active.current = undefined;
          setVerifying(false);
        }
      });
  }
  function prepareCopy() {
    withFreshResult(async (current) => {
      setVerified(current.content);
      const versions = [
        ...new Set(
          Object.values(job.category_versions ?? {}).map((v) =>
            v.split(":")[0].slice(0, 8),
          ),
        ),
      ];
      notify(
        tr("已核对版本 {0}，点击「复制已核对快照」复制", versions.join(" · ")),
      );
    });
  }
  function copyContentNow(copyError: (e: unknown) => void) {
    if (!result) return;
    if (job.mode === "observed") {
      void copy(draft ?? result.content)
        .then(() => notify(tr("完整规则已复制")))
        .catch(copyError);
      return;
    }
    withFreshResult(async () => {}, copyError);
  }
  return {
    verifying,
    verifiedCopy,
    withFreshResult,
    prepareCopy,
    copyContentNow,
  };
}
