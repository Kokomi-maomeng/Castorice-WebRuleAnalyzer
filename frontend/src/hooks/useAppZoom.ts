import { useEffect, useLayoutEffect, useState } from "react";

const levels = [50, 67, 80, 90, 100, 110, 125, 150, 175, 200];
export const minZoom = levels[0];
export const maxZoom = levels[levels.length - 1];

export function useAppZoom() {
  const [zoom, setZoom] = useState(100);
  const [zoomOpen, setZoomOpen] = useState(false);
  const supported = globalThis.CSS?.supports?.("zoom", "1") ?? true;

  function changeZoom(action: "in" | "out" | "reset") {
    setZoom((current) => {
      if (action === "reset") return 100;
      const next = levels.indexOf(current) + (action === "in" ? 1 : -1);
      return levels[Math.min(levels.length - 1, Math.max(0, next))];
    });
  }

  useEffect(() => {
    if (!supported) return;
    function shortcut(command: "in" | "out" | "reset") {
      setZoomOpen(
        command !== "reset" && !document.querySelector('[role="dialog"]'),
      );
      changeZoom(command);
    }
    function keydown(event: KeyboardEvent) {
      if (!(event.ctrlKey || event.metaKey) || event.altKey) return;
      const action = { "+": "in", "=": "in", "-": "out", 0: "reset" } as const;
      if (!Object.hasOwn(action, event.key)) return;
      event.preventDefault();
      shortcut(action[event.key as keyof typeof action]);
    }

    let lastWheel = 0;
    let direction = 0;
    let travel = 0;
    function wheel(event: WheelEvent) {
      if (
        !event.ctrlKey ||
        event.altKey ||
        !event.deltaY ||
        event.defaultPrevented ||
        !event.cancelable
      )
        return;
      // Cancel host zoom even at the limits, before any nested scroll area
      // handles the wheel. Only the workspace may change scale.
      event.preventDefault();

      // A smooth wheel or trackpad can send many tiny pixel deltas for one
      // gesture. Respond immediately, then accumulate movement in that direction.
      const sign = Math.sign(event.deltaY);
      const continuous =
        sign === direction && event.timeStamp - lastWheel < 160;
      lastWheel = event.timeStamp;
      direction = sign;
      if (continuous && event.deltaMode === WheelEvent.DOM_DELTA_PIXEL) {
        travel += Math.abs(event.deltaY);
        if (travel < 60) return;
      }
      travel = 0;
      shortcut(sign < 0 ? "in" : "out");
    }
    window.addEventListener("keydown", keydown);
    window.addEventListener("wheel", wheel, { capture: true, passive: false });
    return () => {
      window.removeEventListener("keydown", keydown);
      window.removeEventListener("wheel", wheel, true);
    };
  }, [supported]);

  useLayoutEffect(() => {
    const root = document.documentElement;
    root.style.setProperty("--app-zoom", String(zoom / 100));
    return () => {
      root.style.removeProperty("--app-zoom");
    };
  }, [zoom]);

  return { zoom, changeZoom, supported, zoomOpen, setZoomOpen };
}
