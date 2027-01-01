import { useEffect, useId, useRef, useState } from "react";
import { ButtonBase, IconButton, Tooltip } from "@mui/material";
import {
  CheckRounded,
  ContentCopyRounded,
  FolderOpenOutlined,
  OpenInNewRounded,
  MoreHorizRounded,
} from "@mui/icons-material";
import { tr } from "../i18n";
import { copy } from "../services/api";

type Target = "data" | "exports";
type State = "idle" | "opening" | "copying" | "opened" | "copied";

async function launch(target: Target) {
  const openDirectory = window.castoriceWindow?.openDirectory;
  if (!openDirectory) return "unavailable";
  let timer: number | undefined;
  try {
    return await Promise.race([
      openDirectory(target),
      new Promise<"unavailable">((resolve) => {
        timer = window.setTimeout(() => resolve("unavailable"), 3000);
      }),
    ]);
  } catch {
    return "unavailable";
  } finally {
    window.clearTimeout(timer);
  }
}

export default function StorageDirectory({
  target,
  path,
  notify,
}: {
  target: Target;
  path: string;
  notify: (message: string) => void;
}) {
  const id = useId();
  const text = useRef<HTMLSpanElement>(null);
  const reset = useRef<number>(undefined);
  const [state, setState] = useState<State>("idle");
  const data = target === "data";
  const title = data ? tr("数据目录") : tr("导出目录");
  const openLabel = data ? tr("打开数据目录") : tr("打开导出目录");
  const copyLabel = data ? tr("复制数据目录路径") : tr("复制导出目录路径");
  const busy = state === "opening" || state === "copying";
  useEffect(() => () => window.clearTimeout(reset.current), []);

  async function activate(open: boolean) {
    if (busy) return;
    window.clearTimeout(reset.current);
    setState(open ? "opening" : "copying");
    const result = open ? await launch(target) : "unavailable";
    // A late native response must not change the clipboard after leaving settings.
    if (!text.current) return;
    if (result === "opened") {
      setState("opened");
    } else {
      try {
        if (result !== "copied") await copy(path);
        if (!text.current) return;
        setState("copied");
        notify(
          open
            ? tr("无法打开文件夹，已复制{0}路径", title)
            : tr("已复制{0}路径", title),
        );
      } catch {
        if (!text.current) return;
        setState("idle");
        window.getSelection()?.selectAllChildren(text.current);
        notify(tr("无法自动复制，请手动复制{0}路径", title));
        return;
      }
    }
    reset.current = window.setTimeout(() => setState("idle"), 1800);
  }

  return (
    <div className="storage-directory" data-state={state} aria-busy={busy}>
      <Tooltip
        describeChild
        title={openLabel}
        placement={data ? "top" : "bottom"}
        disableInteractive
      >
        <ButtonBase
          className="storage-path-open"
          aria-label={openLabel}
          aria-describedby={id}
          aria-disabled={busy}
          onClick={() => void activate(true)}
        >
          <span className="storage-path-label">
            <FolderOpenOutlined fontSize="small" />
            {title}
          </span>
          <span className="storage-path-value" dir="auto" id={id} ref={text}>
            {path}
          </span>
          <span className="storage-path-action" key={state}>
            {state === "opening" ? (
              <MoreHorizRounded />
            ) : state === "opened" ? (
              <CheckRounded />
            ) : (
              <OpenInNewRounded />
            )}
          </span>
        </ButtonBase>
      </Tooltip>
      <Tooltip
        title={copyLabel}
        placement={data ? "top" : "bottom"}
        disableInteractive
      >
        <IconButton
          size="small"
          className="storage-path-copy"
          aria-label={copyLabel}
          aria-disabled={busy}
          onClick={() => void activate(false)}
        >
          {state === "copied" ? <CheckRounded /> : <ContentCopyRounded />}
        </IconButton>
      </Tooltip>
    </div>
  );
}
