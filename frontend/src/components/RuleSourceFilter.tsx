import { useEffect, useId, useRef, useState, type CSSProperties } from "react";
import {
  Button,
  Checkbox,
  FormControlLabel,
  IconButton,
  Paper,
  Tooltip,
  Typography,
} from "@mui/material";
import {
  CloseRounded,
  FilterAltOutlined,
  FilterAltRounded,
} from "@mui/icons-material";
import { tr } from "../i18n";
import type { RuleSource } from "../types";

export default function RuleSourceFilter({
  sources,
  selected,
  toggle,
  clear,
}: {
  sources: RuleSource[];
  selected: string[];
  toggle: (id: string) => void;
  clear: () => void;
}) {
  const [open, setOpen] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const id = useId();
  const count = selected.length;
  const label = tr("规则来源筛选");
  const rows = sources.length + (count ? 1 : 0);
  useEffect(() => {
    if (!open) return;
    function outside(event: Event) {
      const target = event.target;
      if (
        !(target instanceof Node) ||
        !root.current ||
        root.current.contains(target)
      )
        return;
      // WebKit can focus the surrounding dialog between pointerdown and
      // click on a checkbox. A real outside press is handled by pointerdown.
      if (event.type === "focusin" && target.contains(root.current)) return;
      setOpen(false);
    }
    function escape(event: KeyboardEvent) {
      if (event.key !== "Escape" || event.isComposing) return;
      event.preventDefault();
      event.stopPropagation();
      setOpen(false);
      trigger.current?.focus({ preventScroll: true });
    }
    document.addEventListener("pointerdown", outside, true);
    document.addEventListener("focusin", outside, true);
    document.addEventListener("keydown", escape, true);
    return () => {
      document.removeEventListener("pointerdown", outside, true);
      document.removeEventListener("focusin", outside, true);
      document.removeEventListener("keydown", escape, true);
    };
  }, [open]);
  return (
    <Paper
      ref={root}
      className="library-filter"
      elevation={open ? 6 : 3}
      data-open={open}
      data-active={!!count}
      style={{ "--filter-height": 54 + rows * 40 + "px" } as CSSProperties}
      sx={(theme) => ({
        "--filter-text": theme.palette.text.primary,
        "--filter-fill": theme.palette.primary.main,
        "--filter-ink": theme.palette.primary.contrastText,
        "--filter-surface": theme.palette.background.paper,
        "--filter-hover": theme.palette.action.hover,
        "--filter-selected": theme.palette.action.selected,
        "--filter-line": theme.palette.divider,
      })}
    >
      <Tooltip title={open ? "" : label}>
        <IconButton
          ref={trigger}
          className="library-filter-trigger"
          aria-label={label}
          aria-expanded={open}
          aria-controls={id}
          onClick={() => setOpen(!open)}
        >
          <span key={selected.join(",")} className="library-filter-symbol">
            {count ? <FilterAltRounded /> : <FilterAltOutlined />}
            {!!count && <b aria-hidden="true">{count}</b>}
          </span>
          <CloseRounded className="library-filter-close" />
        </IconButton>
      </Tooltip>
      <div
        id={id}
        className="library-filter-content"
        inert={!open}
        aria-hidden={!open}
      >
        <Typography
          component="div"
          variant="subtitle2"
          className="library-filter-label"
        >
          {label}
        </Typography>
        <div role="group" aria-label={label} className="library-filter-choices">
          {sources.map((source) => (
            <FormControlLabel
              key={source.id}
              data-checked={selected.includes(source.id)}
              control={
                <Checkbox
                  size="small"
                  checked={selected.includes(source.id)}
                  onChange={() => toggle(source.id)}
                />
              }
              label={source.name?.split(" / ")[0] || source.id}
            />
          ))}
          {!!count && (
            <Button
              size="small"
              onClick={() => {
                clear();
                trigger.current?.focus({ preventScroll: true });
              }}
            >
              {tr("取消所有筛选")}
            </Button>
          )}
        </div>
      </div>
    </Paper>
  );
}
