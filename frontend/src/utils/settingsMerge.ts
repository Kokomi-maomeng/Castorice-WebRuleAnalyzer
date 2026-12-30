import type { Settings } from "../types";

// Start from the latest saved form. Only overlay fields edited here, including
// deliberate removal of an optional property such as the proxy.
export function mergeSettings(
  base: Settings,
  draft: Settings,
  latest: Settings,
) {
  let conflict = false;
  function fields<T extends object>(
    before: T,
    local: T,
    current: T,
    skip: string[] = [],
  ): T {
    const out = { ...current };
    for (const k of Object.keys({ ...before, ...local }) as (keyof T)[]) {
      if (skip.includes(String(k)) || local[k] === before[k]) continue;
      if (current[k] !== before[k] && current[k] !== local[k]) conflict = true;
      out[k] = local[k];
    }
    return out;
  }
  const merged = fields(base, draft, latest, [
    "revision",
    "rule_panel_collapsed",
    "scan",
  ]);
  merged.scan = fields(base.scan, draft.scan, latest.scan);
  return { merged, conflict };
}
