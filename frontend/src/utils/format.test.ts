import { expect, it } from "vitest";
import { calendarDay, date, time } from "./format";

it("日期时间在本地时区按年月日排列，时分秒和月日始终补零", () => {
  const value = new Date(2026, 0, 2, 3, 4, 5).toISOString();
  expect(date(value)).toBe("2026/01/02 03:04:05");
  expect(time(value)).toBe("03:04:05");
  expect(calendarDay("2026-01-02")).toBe("2026/01/02");
  expect(date("bad-date")).toBe("—");
  expect(time("bad-date")).toBe("—");
  expect(time()).toBe("—");
});
