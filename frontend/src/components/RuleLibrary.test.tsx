import {
  cleanup,
  waitFor,
  fireEvent,
  render,
  screen,
  act,
} from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import RuleLibrary from "./RuleLibrary";
const { mockAPI } = vi.hoisted(() => ({ mockAPI: vi.fn() }));
vi.mock("../services/api", () => ({
  api: mockAPI,
  copy: vi.fn(),
  download: vi.fn(),
}));
afterEach(() => {
  cleanup();
  vi.clearAllMocks();
  vi.useRealTimers();
});

it("在分类之间切换时分别保留草稿", async () => {
  const categories = ["alpha", "beta"].map((name) => ({
    id: "v2fly:" + name,
    source: "v2fly",
    name,
    version: "one",
    raw: name + " original",
  }));
  mockAPI.mockImplementation(async (path: string) => {
    if (path === "/rules/sources")
      return [{ id: "v2fly", name: "v2fly", version: "one" }];
    if (path.startsWith("/rules/categories")) return categories;
    if (path.startsWith("/rules/content"))
      return categories.find((c) => path.endsWith(encodeURIComponent(c.id)));
    throw new Error(path);
  });
  render(
    <RuleLibrary onClose={vi.fn()} notify={vi.fn()} onRematch={vi.fn()} />,
  );
  const button = async (name: string) =>
    screen.findByRole("button", { name: new RegExp("^" + name) });
  const editor = () => screen.getByRole("textbox", { name: "规则原文编辑区" });
  fireEvent.click(await button("alpha"));
  await waitFor(() => expect(editor()).toHaveValue("alpha original"));
  fireEvent.change(editor(), { target: { value: "alpha draft" } });
  fireEvent.click(await button("beta"));
  await waitFor(() => expect(editor()).toHaveValue("beta original"));
  fireEvent.change(editor(), { target: { value: "beta draft" } });
  fireEvent.click(await button("alpha"));
  await waitFor(() => expect(editor()).toHaveValue("alpha draft"));
  fireEvent.click(await button("beta"));
  await waitFor(() => expect(editor()).toHaveValue("beta draft"));
});
it("其他来源更新不重载编辑区，同源更新保留草稿直到明确采用", async () => {
  vi.useFakeTimers();
  let own = "one",
    other = "one";
  const category = () => ({
    id: "v2fly:app",
    source: "v2fly",
    name: "app",
    version: own,
    raw: "original " + own + "\nsecond line",
    warnings: [],
  });
  mockAPI.mockImplementation(async (path: string) => {
    if (path === "/rules/sources")
      return [
        { id: "v2fly", version: own },
        { id: "blackmatrix7", version: other },
      ];
    if (path.startsWith("/rules/categories")) return [category()];
    if (path.startsWith("/rules/content")) return category();
    throw new Error(path);
  });
  render(
    <RuleLibrary
      initialCategory="v2fly:app"
      onClose={vi.fn()}
      onRematch={vi.fn()}
      notify={vi.fn()}
    />,
  );
  await act(async () => {
    await vi.advanceTimersByTimeAsync(250);
  });
  const editor = screen.getByRole("textbox", { name: "规则原文编辑区" });
  expect(editor).toHaveValue("original one\nsecond line");
  expect(editor.parentElement?.querySelector(".line-number")?.textContent).toBe(
    "1\n2",
  );
  expect(screen.queryByRole("button", { name: "下载" })).toBeNull();
  expect(screen.queryByRole("button", { name: "规则库术语说明" })).toBeNull();
  fireEvent.change(editor, { target: { value: "my draft" } });
  const loads = mockAPI.mock.calls.filter(([path]) =>
    path.startsWith("/rules/content"),
  ).length;
  other = "two";
  fireEvent.change(screen.getByRole("textbox", { name: "搜索规则分类" }), {
    target: { value: "app" },
  });
  await act(async () => {
    await vi.advanceTimersByTimeAsync(250);
  });
  expect(mockAPI).toHaveBeenCalledWith(
    "/rules/categories?q=app",
    "GET",
    undefined,
    expect.objectContaining({ signal: expect.any(AbortSignal) }),
  );
  expect(editor).toHaveValue("my draft");
  expect(
    mockAPI.mock.calls.filter(([path]) => path.startsWith("/rules/content")),
  ).toHaveLength(loads);
  own = "two";
  fireEvent.change(screen.getByRole("textbox", { name: "搜索规则分类" }), {
    target: { value: "app2" },
  });
  await act(async () => {
    await vi.advanceTimersByTimeAsync(250);
  });
  const adopt = screen.getByRole("button", { name: "采用新原文" });
  expect(screen.getByRole("textbox", { name: "规则原文编辑区" })).toHaveValue(
    "my draft",
  );
  fireEvent.click(adopt);
  expect(screen.getByRole("textbox", { name: "规则原文编辑区" })).toHaveValue(
    "original two\nsecond line",
  );
});
