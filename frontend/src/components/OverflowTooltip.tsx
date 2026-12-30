import { Tooltip } from "@mui/material";
import { useLayoutEffect, useRef, useState, type ReactElement } from "react";

// Check the actual text box, including labels hidden by container queries.
// Only observe a visible tip, never every row of a long list.
export default function OverflowTooltip({
  children,
  title,
  selector,
  extra = false,
}: {
  children: ReactElement;
  title: string;
  selector?: string;
  extra?: boolean;
}) {
  const target = useRef<HTMLElement>(null);
  const [open, setOpen] = useState(false);
  const boxes = () => {
    const root = target.current;
    return !root
      ? []
      : selector
        ? Array.from(root.querySelectorAll<HTMLElement>(selector))
        : [root];
  };
  function needed() {
    return (
      !!title &&
      (extra ||
        boxes().some(
          (box) =>
            box.scrollWidth > box.clientWidth ||
            getComputedStyle(box).display === "none",
        ))
    );
  }
  useLayoutEffect(() => {
    if (!open) return;
    const update = () => {
      if (!needed()) setOpen(false);
    };
    update();
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(update);
    boxes().forEach((box) => observer.observe(box));
    return () => observer.disconnect();
  }, [open, selector, title, extra]);

  return (
    <Tooltip
      ref={target}
      describeChild
      disableInteractive
      open={open}
      onOpen={() => setOpen(needed())}
      onClose={() => setOpen(false)}
      title={
        title ? <span style={{ whiteSpace: "pre-line" }}>{title}</span> : ""
      }
    >
      {children}
    </Tooltip>
  );
}
