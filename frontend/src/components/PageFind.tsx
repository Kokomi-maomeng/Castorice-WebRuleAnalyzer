import { tr } from "../i18n";
import { Tooltip } from "@mui/material";
import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type CSSProperties,
} from "react";
import { createPortal } from "react-dom";
import {
  Box,
  Fade,
  IconButton,
  InputBase,
  Paper,
  Typography,
} from "@mui/material";
import {
  CloseRounded,
  DragIndicatorRounded,
  KeyboardArrowDownRounded,
  KeyboardArrowUpRounded,
} from "@mui/icons-material";
import {
  findLayerSelector,
  findSurface,
  matchRects,
  pageFindLimit,
  pageMatches,
  samePageMatch,
  type PageMatch,
} from "../utils/pageFind";
import "../styles/page-find.css";

const allHighlight = "castorice-find";
const currentHighlight = "castorice-find-current";
const emptyResults = { matches: [] as PageMatch[], index: 0, overflow: false };

function isFindNode(node: Node) {
  return !!(node instanceof Element ? node : node.parentElement)?.closest(
    findLayerSelector,
  );
}

export default function PageFind({
  request,
  zoom,
}: {
  request: number;
  zoom: number;
}) {
  const [open, setOpen] = useState(false);
  const [focusRequest, focusFind] = useState(0);
  const [host, setHost] = useState<Element>(document.body);
  const [query, setQuery] = useState("");
  const [results, setResults] = useState(emptyResults);
  const [position, setPosition] = useState<{ x: number; y: number }>();
  const [markers, setMarkers] = useState<DOMRect[]>([]);
  const field = useRef<HTMLInputElement>(null);
  const layer = useRef<HTMLDivElement>(null);
  const bar = useRef<HTMLDivElement>(null);
  const previousFocus = useRef<HTMLElement | null>(null);
  const drag = useRef<{ id: number; x: number; y: number }>(null);
  const reveal = useRef(false);
  const previousMatch = useRef<PageMatch>(undefined);
  const active = results.matches[results.index];

  function show() {
    setHost(findSurface().host);
    if (!open) {
      previousFocus.current =
        document.activeElement instanceof HTMLElement
          ? document.activeElement
          : null;
      setOpen(true);
    }
    focusFind((value) => value + 1);
  }

  function close() {
    const focused = layer.current?.contains(document.activeElement);
    setOpen(false);
    setResults(emptyResults);
    if (
      focused &&
      previousFocus.current?.isConnected &&
      !previousFocus.current.closest("[inert], [aria-hidden='true']")
    ) {
      previousFocus.current.focus({ preventScroll: true });
    }
  }

  function step(direction: number) {
    reveal.current = true;
    setResults((old) => {
      const count = old.matches.length;
      return count
        ? { ...old, index: (old.index + direction + count) % count }
        : old;
    });
  }

  useEffect(() => {
    if (!request) return;
    if (open) close();
    else show();
  }, [request]);

  useEffect(() => {
    function keydown(event: KeyboardEvent) {
      if (event.isComposing) return;
      const find =
        (event.ctrlKey || event.metaKey) &&
        !event.shiftKey &&
        !event.altKey &&
        event.key.toLowerCase() === "f";
      const next =
        event.key === "F3" && !event.ctrlKey && !event.metaKey && !event.altKey;
      if (!find && !next && !(open && event.key === "Escape")) return;
      event.preventDefault();
      event.stopPropagation();
      if (find || (next && !open)) show();
      else if (event.key === "Escape") close();
      else step(event.shiftKey ? -1 : 1);
    }
    window.addEventListener("keydown", keydown, true);
    return () => window.removeEventListener("keydown", keydown, true);
  }, [open]);

  useLayoutEffect(() => {
    if (!open) return;
    field.current?.focus({ preventScroll: true });
    field.current?.select();
    const measure = () =>
      layer.current?.style.setProperty(
        "--find-height",
        `${bar.current?.offsetHeight ?? 48}px`,
      );
    measure();
    const observer = new ResizeObserver(measure);
    if (bar.current) observer.observe(bar.current);
    return () => observer.disconnect();
  }, [host, open, focusRequest]);

  useEffect(() => {
    if (!open) return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    function refresh() {
      timer = undefined;
      const { scope, host: nextHost } = findSurface();
      setHost(nextHost);
      const next = scope ? pageMatches(scope, query) : [];
      const overflow = next.length > pageFindLimit;
      if (overflow) next.pop();
      setResults((old) => {
        if (!next.length && !old.matches.length) return old;
        const same = next.findIndex((match) =>
          samePageMatch(match, old.matches[old.index]),
        );
        return {
          matches: next,
          overflow,
          index:
            same < 0 ? Math.max(0, Math.min(old.index, next.length - 1)) : same,
        };
      });
    }

    function schedule() {
      if (timer === undefined) timer = setTimeout(refresh, 72);
    }

    function textChanged(event: Event) {
      if (event.target instanceof Node && !isFindNode(event.target)) schedule();
    }

    const observer = new MutationObserver((records) => {
      if (
        records.some((record) => {
          if (isFindNode(record.target)) return false;
          if (record.type !== "childList") return true;
          return [...record.addedNodes, ...record.removedNodes].some(
            (node) => !isFindNode(node),
          );
        })
      )
        schedule();
    });
    observer.observe(document.body, {
      subtree: true,
      childList: true,
      characterData: true,
      attributes: true,
      attributeFilter: [
        "aria-hidden",
        "hidden",
        "inert",
        "class",
        "data-mobile-panel",
        "data-settings-open",
        "data-wide",
      ],
    });
    document.addEventListener("input", textChanged, true);
    document.addEventListener("change", textChanged, true);
    window.addEventListener("resize", schedule);
    schedule();
    return () => {
      clearTimeout(timer);
      observer.disconnect();
      document.removeEventListener("input", textChanged, true);
      document.removeEventListener("change", textChanged, true);
      window.removeEventListener("resize", schedule);
    };
  }, [open, query, zoom]);

  useLayoutEffect(() => {
    const highlights = globalThis.CSS?.highlights;
    const supported = !!highlights && typeof Highlight !== "undefined";
    if (!open || !active) {
      previousMatch.current = undefined;
      setMarkers([]);
      return;
    }
    if (supported) {
      highlights.set(
        allHighlight,
        new Highlight(
          ...results.matches.flatMap((match) =>
            "range" in match ? [match.range] : [],
          ),
        ),
      );
      if ("range" in active) {
        const current = new Highlight(active.range);
        current.priority = 1;
        highlights.set(currentHighlight, current);
      }
    }
    const scroll = reveal.current || !previousMatch.current;
    reveal.current = false;
    previousMatch.current = active;
    const render = (bringIntoView: boolean) => {
      const bounds = matchRects(active, bringIntoView);
      const surface = layer.current?.getBoundingClientRect();
      if (!surface || !layer.current) return;
      const scale = surface.width / layer.current.offsetWidth || 1;
      setMarkers(
        bounds.map(
          (rect) =>
            new DOMRect(
              (rect.left - surface.left) / scale,
              (rect.top - surface.top) / scale,
              rect.width / scale,
              rect.height / scale,
            ),
        ),
      );
    };
    render(scroll);
    let frame = 0;
    function updateMarker() {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => render(false));
    }
    window.addEventListener("scroll", updateMarker, true);
    window.addEventListener("resize", updateMarker);
    return () => {
      highlights?.delete(allHighlight);
      highlights?.delete(currentHighlight);
      cancelAnimationFrame(frame);
      window.removeEventListener("scroll", updateMarker, true);
      window.removeEventListener("resize", updateMarker);
    };
  }, [open, active, results, host, zoom]);

  function placeAt(x: number, y: number) {
    if (!layer.current || !bar.current) return;
    const surface = layer.current.getBoundingClientRect();
    const box = bar.current.getBoundingClientRect();
    const margin = (surface.width / layer.current.offsetWidth || 1) * 8;
    const fraction = (offset: number, space: number) =>
      Math.max(0, Math.min(1, offset / Math.max(1, space)));
    setPosition({
      x: fraction(
        x - surface.left - margin,
        surface.width - box.width - margin * 2,
      ),
      y: fraction(
        y - surface.top - margin,
        surface.height - box.height - margin * 2,
      ),
    });
  }

  const count = results.matches.length;
  const countLabel = query.trim()
    ? count
      ? `${results.index + 1} / ${count}${results.overflow ? "+" : ""}`
      : tr("无匹配")
    : "";

  return createPortal(
    <Box className="page-find-layer" data-page-find="" ref={layer}>
      {open &&
        markers.map((rect, index) => (
          <Box
            key={index}
            aria-hidden="true"
            className="page-find-marker"
            style={{
              left: rect.x,
              top: rect.y,
              width: rect.width,
              height: rect.height,
            }}
          />
        ))}
      <Box
        className="page-find-position"
        ref={bar}
        style={
          position
            ? ({
                "--find-x": position.x,
                "--find-y": position.y,
              } as CSSProperties)
            : undefined
        }
      >
        <Fade in={open} mountOnEnter unmountOnExit>
          <Paper
            component="section"
            role="search"
            aria-label={tr("页面查找")}
            inert={!open}
            className="page-find-bar"
            elevation={8}
            sx={{ borderColor: "divider" }}
          >
            <Tooltip describeChild title={tr("拖动查找栏，或用方向键移动")}>
              <IconButton
                aria-label={tr("移动查找栏")}
                size="small"
                className="page-find-handle"
                onPointerDown={(event) => {
                  if (!event.isPrimary || event.button !== 0 || !bar.current)
                    return;
                  const box = bar.current.getBoundingClientRect();
                  drag.current = {
                    id: event.pointerId,
                    x: event.clientX - box.left,
                    y: event.clientY - box.top,
                  };
                  event.currentTarget.setPointerCapture(event.pointerId);
                  event.preventDefault();
                }}
                onPointerMove={(event) => {
                  if (drag.current?.id !== event.pointerId) return;
                  placeAt(
                    event.clientX - drag.current.x,
                    event.clientY - drag.current.y,
                  );
                }}
                onLostPointerCapture={() => {
                  drag.current = null;
                }}
                onKeyDown={(event) => {
                  if (!bar.current || !layer.current) return;
                  const offsets: Record<string, [number, number]> = {
                    ArrowLeft: [-16, 0],
                    ArrowRight: [16, 0],
                    ArrowUp: [0, -16],
                    ArrowDown: [0, 16],
                  };
                  if (!Object.hasOwn(offsets, event.key)) return;
                  const [x, y] = offsets[event.key];
                  const box = bar.current.getBoundingClientRect();
                  const scale = box.width / bar.current.offsetWidth || 1;
                  event.preventDefault();
                  placeAt(box.left + x * scale, box.top + y * scale);
                }}
              >
                <DragIndicatorRounded fontSize="small" />
              </IconButton>
            </Tooltip>
            <InputBase
              inputRef={field}
              value={query}
              placeholder={tr("查找页面文字")}
              className="page-find-input"
              inputProps={{ "aria-label": tr("查找页面文字"), maxLength: 256 }}
              onChange={(event) => {
                reveal.current = true;
                setQuery(event.target.value);
                setResults(emptyResults);
              }}
              onKeyDown={(event) => {
                if (event.key === "Enter" && !event.nativeEvent.isComposing) {
                  event.preventDefault();
                  step(event.shiftKey ? -1 : 1);
                }
              }}
            />
            <Typography
              className="page-find-count"
              variant="caption"
              color="text.secondary"
              role="status"
            >
              {countLabel}
            </Typography>
            <Tooltip
              describeChild
              title={count ? tr("上一个匹配（Shift+Enter）") : ""}
            >
              <IconButton
                size="small"
                disabled={!count}
                aria-label={tr("上一个匹配")}
                onClick={() => step(-1)}
              >
                <KeyboardArrowUpRounded fontSize="small" />
              </IconButton>
            </Tooltip>
            <Tooltip
              describeChild
              title={count ? tr("下一个匹配（Enter）") : ""}
            >
              <IconButton
                size="small"
                disabled={!count}
                aria-label={tr("下一个匹配")}
                onClick={() => step(1)}
              >
                <KeyboardArrowDownRounded fontSize="small" />
              </IconButton>
            </Tooltip>
            <Tooltip describeChild title={tr("关闭查找（Esc）")}>
              <IconButton
                size="small"
                aria-label={tr("关闭查找")}
                onClick={close}
              >
                <CloseRounded fontSize="small" />
              </IconButton>
            </Tooltip>
          </Paper>
        </Fade>
      </Box>
    </Box>,
    host,
  );
}
