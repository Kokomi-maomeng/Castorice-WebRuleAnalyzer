import { it, expect } from "vitest";
import { mergeSettings } from "./settingsMerge";
import { defaultSettings } from "../test-settings";
it("合并不同窗口的修改并保留环境暂不可用时的交互偏好", () => {
  const base = {
    ...defaultSettings,
    revision: "a",
    scan: { ...defaultSettings.scan, mode: "interactive" as const },
  };
  const current = {
    ...base,
    revision: "b",
    policy: "NEW",
    rule_panel_collapsed: true,
  };
  const draft = { ...base, theme: "dark" as const };
  expect(mergeSettings(base, draft, current)).toEqual({
    conflict: false,
    merged: { ...current, theme: "dark" },
  });
  const newer = {
    ...current,
    scan: { ...current.scan, mode: "explore" as const },
  };
  expect(mergeSettings(base, draft, newer).merged.scan.mode).toBe("explore");
  const mine = { ...draft, policy: "LOCAL" };
  expect(mergeSettings(base, mine, newer)).toEqual({
    conflict: true,
    merged: { ...newer, theme: "dark", policy: "LOCAL" },
  });
});
