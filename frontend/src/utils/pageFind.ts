type Field = HTMLInputElement | HTMLTextAreaElement;

export type PageMatch =
  { range: Range } | { field: Field; start: number; end: number };

export const pageFindLimit = 10_000;
export const findLayerSelector = "[data-page-find]";

const hidden = `[hidden], [inert], [aria-hidden='true'], .sr-only, ${findLayerSelector}`;
const ignored = `${hidden}, script, style, noscript, option`;

export function findSurface() {
  const dialogs = document.querySelectorAll<HTMLElement>(
    ".MuiDialog-paper[role='dialog'], .MuiPopover-paper",
  );
  const active = Array.from(dialogs)
    .reverse()
    .find(
      (dialog) => !dialog.closest(hidden) && dialog.getClientRects().length,
    );
  if (active) {
    return {
      scope: active,
      host: active.closest(".MuiDialog-container") ?? active,
    };
  }
  return {
    scope: document.querySelector<HTMLElement>(".app-shell"),
    host: document.body,
  };
}

export function pageMatches(scope: HTMLElement, query: string): PageMatch[] {
  const words = query.trim().split(/\s+/u);
  if (!words[0]) return [];
  const pattern = new RegExp(
    words
      .map((word) => word.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"))
      .join("\\s+"),
    "giu",
  );
  const matches: PageMatch[] = [];
  let inlineText: { node: Text; start: number }[] = [];
  let textLength = 0;

  function findIn(text: string, add: (start: number, end: number) => void) {
    pattern.lastIndex = 0;
    for (let match = pattern.exec(text); match; match = pattern.exec(text)) {
      add(match.index, pattern.lastIndex);
      if (matches.length > pageFindLimit) break;
    }
  }

  function flush() {
    if (inlineText.length && matches.length <= pageFindLimit) {
      let part = 0;
      findIn(inlineText.map(({ node }) => node.data).join(""), (start, end) => {
        while (inlineText[part + 1]?.start <= start) part++;
        const first = inlineText[part];
        while (inlineText[part + 1]?.start < end) part++;
        const last = inlineText[part];
        const range = new Range();
        range.setStart(first.node, start - first.start);
        range.setEnd(last.node, end - last.start);
        matches.push({ range });
      });
    }
    inlineText = [];
    textLength = 0;
  }

  function visit(node: Node) {
    if (matches.length > pageFindLimit) return;
    if (node instanceof Text && node.length) {
      inlineText.push({ node, start: textLength });
      textLength += node.length;
    }
    if (!(node instanceof HTMLElement) || node.matches(ignored)) return;
    const style = getComputedStyle(node);
    if (
      style.display === "none" ||
      style.visibility === "hidden" ||
      style.contentVisibility === "hidden"
    )
      return;
    if (
      node instanceof HTMLTextAreaElement ||
      node instanceof HTMLInputElement
    ) {
      flush();
      if (
        node instanceof HTMLInputElement &&
        !["text", "search", "url", "email", "tel", "number"].includes(node.type)
      )
        return;
      if (matches.length <= pageFindLimit)
        findIn(node.value, (start, end) =>
          matches.push({ field: node, start, end }),
        );
      return;
    }
    const boundary =
      node.tagName === "BR" || !/^(inline|contents$)/.test(style.display);
    if (boundary) flush();
    for (const child of node.childNodes) visit(child);
    if (boundary) flush();
  }

  visit(scope);
  flush();
  return matches;
}

export function samePageMatch(a?: PageMatch, b?: PageMatch) {
  if (!a || !b) return a === b;
  if ("range" in a && "range" in b) {
    return (
      a.range.startContainer === b.range.startContainer &&
      a.range.startOffset === b.range.startOffset &&
      a.range.endOffset === b.range.endOffset
    );
  }
  return (
    "field" in a &&
    "field" in b &&
    a.field === b.field &&
    a.start === b.start &&
    a.end === b.end
  );
}

function fieldRects(field: Field, start: number, end: number, reveal: boolean) {
  const style = getComputedStyle(field);
  const mirror = document.createElement("div");
  Object.assign(mirror.style, {
    position: "fixed",
    visibility: "hidden",
    top: "0",
    left: "0",
    width: `${field.clientWidth}px`,
    font: style.font,
    padding: style.padding,
    textIndent: style.textIndent,
    letterSpacing: style.letterSpacing,
    wordSpacing: style.wordSpacing,
    tabSize: style.tabSize,
    textTransform: style.textTransform,
    direction: style.direction,
    textAlign: style.textAlign,
    whiteSpace:
      field instanceof HTMLTextAreaElement && field.wrap !== "off"
        ? "pre-wrap"
        : "pre",
    overflowWrap: style.overflowWrap,
  });
  mirror.setAttribute("data-page-find", "");
  const text = document.createTextNode(field.value);
  mirror.append(text);
  document.body.append(mirror);
  const range = new Range();
  range.setStart(text, Math.min(start, text.length));
  range.setEnd(text, Math.min(end, text.length));
  const origin = mirror.getBoundingClientRect();
  const rects = Array.from(range.getClientRects());
  mirror.remove();
  const box = field.getBoundingClientRect();
  const scale = box.width / field.offsetWidth || 1;
  if (reveal && rects[0]) {
    const x = (rects[0].left - origin.left) / scale;
    const y = (rects[0].top - origin.top) / scale;
    field.scrollLeft += revealOffset(
      x - field.scrollLeft,
      x - field.scrollLeft + rects[0].width / scale,
      field.clientWidth,
    );
    field.scrollTop += revealOffset(
      y - field.scrollTop,
      y - field.scrollTop + rects[0].height / scale,
      field.clientHeight,
    );
  }
  return rects.map(
    (rect) =>
      new DOMRect(
        box.left +
          (field.clientLeft - field.scrollLeft) * scale +
          rect.left -
          origin.left,
        box.top +
          (field.clientTop - field.scrollTop) * scale +
          rect.top -
          origin.top,
        rect.width,
        rect.height,
      ),
  );
}

function revealOffset(start: number, end: number, size: number) {
  if (start < 0) return start;
  if (end > size) return Math.min(start, end - size);
  return 0;
}

export function matchRects(match: PageMatch, reveal: boolean) {
  const field = "field" in match ? match.field : undefined;
  const range = "range" in match ? match.range : undefined;
  const anchor = field ?? range?.startContainer.parentElement;
  if (!anchor?.isConnected) return [];
  const rects = () =>
    "field" in match
      ? fieldRects(match.field, match.start, match.end, false)
      : Array.from(match.range.getClientRects());

  if (reveal) {
    if ("field" in match) {
      match.field.scrollIntoView({ block: "nearest", inline: "nearest" });
      fieldRects(match.field, match.start, match.end, true);
    } else {
      for (let el = anchor; el; el = el.parentElement!) {
        if (
          el.scrollWidth <= el.clientWidth &&
          el.scrollHeight <= el.clientHeight
        )
          continue;
        const style = getComputedStyle(el);
        const box = el.getBoundingClientRect();
        const rect = rects()[0];
        if (!rect) break;
        const scale = box.width / el.offsetWidth || 1;
        if (/(auto|scroll)/.test(style.overflowX)) {
          el.scrollLeft += revealOffset(
            (rect.left - box.left) / scale - el.clientLeft,
            (rect.right - box.left) / scale - el.clientLeft,
            el.clientWidth,
          );
        }
        if (/(auto|scroll)/.test(style.overflowY)) {
          el.scrollTop += revealOffset(
            (rect.top - box.top) / scale - el.clientTop,
            (rect.bottom - box.top) / scale - el.clientTop,
            el.clientHeight,
          );
        }
      }
    }
  }
  let left = 0,
    top = 0,
    right = window.innerWidth,
    bottom = window.innerHeight;
  for (let el = anchor; el; el = el.parentElement!) {
    const style = getComputedStyle(el);
    if (
      el !== field &&
      style.overflowX === "visible" &&
      style.overflowY === "visible"
    )
      continue;
    const box = el.getBoundingClientRect();
    const scale = box.width / el.offsetWidth || 1;
    const contentLeft = box.left + el.clientLeft * scale;
    const contentTop = box.top + el.clientTop * scale;
    if (el === field || style.overflowX !== "visible") {
      left = Math.max(left, contentLeft);
      right = Math.min(right, contentLeft + el.clientWidth * scale);
    }
    if (el === field || style.overflowY !== "visible") {
      top = Math.max(top, contentTop);
      bottom = Math.min(bottom, contentTop + el.clientHeight * scale);
    }
  }
  return rects().flatMap((rect) => {
    const x = Math.max(rect.left, left),
      y = Math.max(rect.top, top);
    const width = Math.min(rect.right, right) - x,
      height = Math.min(rect.bottom, bottom) - y;
    return width > 0 && height > 0 ? [new DOMRect(x, y, width, height)] : [];
  });
}
