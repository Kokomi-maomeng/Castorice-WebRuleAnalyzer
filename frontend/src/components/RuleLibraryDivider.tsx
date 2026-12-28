import { tr } from "../i18n";
import { useRef, type PointerEvent } from "react";
import { Box } from "@mui/material";

export default function RuleLibraryDivider({
  controls,
  width,
  min,
  max,
  setWidth,
  setResizing,
}: {
  controls: string;
  width: number;
  min: number;
  max: number;
  setWidth: (width?: number) => void;
  setResizing: (resizing: boolean) => void;
}) {
  const drag = useRef<{ id: number; x: number; width: number; scale: number }>(
    null,
  );

  function move(event: PointerEvent<HTMLDivElement>) {
    const start = drag.current;
    if (start?.id !== event.pointerId) return;
    setWidth(
      Math.max(
        min,
        Math.min(
          max,
          Math.round(start.width + (event.clientX - start.x) / start.scale),
        ),
      ),
    );
  }

  return (
    <Box
      className="library-divider"
      role="separator"
      tabIndex={0}
      aria-label={tr("调整规则分类列表宽度")}
      aria-controls={controls}
      aria-orientation="vertical"
      aria-valuenow={width}
      aria-valuemin={min}
      aria-valuemax={max}
      sx={{ color: "primary.main", borderColor: "divider" }}
      onPointerDown={(event) => {
        if (!event.isPrimary || event.button !== 0) return;
        const handle = event.currentTarget;
        drag.current = {
          id: event.pointerId,
          x: event.clientX,
          width,
          scale: handle.getBoundingClientRect().width / handle.offsetWidth || 1,
        };
        handle.setPointerCapture(event.pointerId);
        setResizing(true);
        event.preventDefault();
      }}
      onPointerMove={move}
      onLostPointerCapture={() => {
        drag.current = null;
        setResizing(false);
      }}
      onDoubleClick={() => setWidth(undefined)}
      onKeyDown={(event) => {
        const step = event.shiftKey ? 32 : 12;
        const widths: Record<string, number> = {
          ArrowLeft: width - step,
          ArrowRight: width + step,
          Home: min,
          End: max,
        };
        if (!Object.hasOwn(widths, event.key)) return;
        event.preventDefault();
        setWidth(Math.max(min, Math.min(max, widths[event.key])));
      }}
    />
  );
}
