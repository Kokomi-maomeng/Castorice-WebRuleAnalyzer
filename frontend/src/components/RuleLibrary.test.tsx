import {
  cleanup,
  waitFor,
  fireEvent,
  render as renderWithProviders,
  screen,
  act,
  within,
} from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { RuleUpdatesProvider } from "../hooks/useRuleUpdates";
import RuleLibrary from "./RuleLibrary";
function render(ui: React.ReactElement) {
  return renderWithProviders(ui, { wrapper: RuleUpdatesProvider });
}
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
  render(<RuleLibrary onClose={vi.fn()} notify={vi.fn()} />);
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
      onClose={vi.fn()}

      notify={vi.fn()}
    />,
  );
  await act(async () => {
    await vi.advanceTimersByTimeAsync(250);
  });
  fireEvent.click(screen.getByRole("button", { name: /^app/ }));
  await act(async () => {
    await vi.advanceTimersByTimeAsync(0);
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

it("设置只显示手动操作，版本与时间分开核对，错误按来源查看", async () => {
  const current = {
    id: "v2fly",
    name: "v2fly / domain-list-community",
    license: "MIT",
    version: "123456789abc",
    remote_version: "123456789abc",
    updated_at: "2026-02-01T00:00:00Z",
    checked_at: "2026-02-01T01:00:00Z",
    category_count: 9,
    loaded_count: 9,
    license_url: "https://example.com/license",
    remote_updated_at: "2026-02-02T00:00:00Z",
  };
  let latest = { ...current };
  mockAPI.mockImplementation(async (path: string) => {
    if (path === "/rules/sources") return [latest];
    if (path.startsWith("/rules/categories")) return [];
    if (path === "/rules/check") {
      latest = {
        ...current,
        remote_version: "different",
        remote_updated_at: "2026-01-01T00:00:00Z",
      };
      return latest;
    }
    if (path === "/rules/sync") throw new Error("模拟网络异常");
    throw new Error(path);
  });
  render(<RuleLibrary onClose={vi.fn()} notify={vi.fn()} />);
  const settings = screen.getByRole("complementary", { name: "规则库设置" });
  const link = await screen.findByRole("link", { name: "MIT" });
  expect(link).toHaveAttribute("href", current.license_url);
  expect(settings).toHaveTextContent("9 / 9 分类 · 已是当前上游版本");
  expect(settings).toHaveTextContent("· 12345678");
  expect(settings).not.toHaveTextContent(/立即更新|自动更新|本地可用|旧缓存/);
  expect(screen.queryByRole("button", { name: "更新 v2fly" })).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "检查更新" }));
  const button = await screen.findByRole("button", { name: "更新 v2fly" });
  expect(settings).toHaveTextContent("上游版本已变动");
  fireEvent.click(button);
  const warning = await screen.findByRole("button", {
    name: "v2fly 的规则库提示",
  });
  expect(screen.queryByText("模拟网络异常")).toBeNull();
  fireEvent.click(warning);
  expect(await screen.findByRole("tooltip")).toHaveTextContent("模拟网络异常");
  fireEvent.keyDown(warning, { key: "Escape" });
  expect(warning).toHaveAttribute("aria-expanded", "false");
  expect(settings).toBeInTheDocument();
});

it("无本地分类时检查成功或失败均不能清理，设置展开才隐藏左侧入口", async () => {
  let checked = false;
  const source = () => ({
    id: "v2fly",
    name: "v2fly",
    version: "",
    category_count: 0,
    loaded_count: 0,
    status: "not_initialized",
    checked_at: checked ? "2026-12-01T00:00:00Z" : undefined,
  });
  mockAPI.mockImplementation(async (path: string) => {
    if (path === "/rules/sources") return [source()];
    if (path.startsWith("/rules/categories")) return [];
    if (path === "/rules/check") {
      if (checked) throw new Error("离线");
      checked = true;
      return source();
    }
    throw new Error(path);
  });
  render(<RuleLibrary onClose={vi.fn()} notify={vi.fn()} />);
  const clear = screen.getByRole("button", { name: "清理规则库" });
  const check = screen.getByRole("button", { name: "检查更新" });
  const open = () =>
    within(
      screen.getByRole("navigation", { name: "规则分类列表" }),
    ).queryByRole("button", { name: "展开规则库设置" });
  await screen.findByRole("button", { name: "全部下载" });
  expect(clear).toBeDisabled();
  expect(open()).toBeNull();
  for (const failed of [false, true]) {
    fireEvent.click(check);
    await waitFor(() => expect(check).toBeEnabled());
    if (failed)
      expect(
        await screen.findByRole("button", { name: "v2fly 的规则库提示" }),
      ).toBeEnabled();
    expect(clear).toBeDisabled();
  }
  const toggle = screen.getByRole("button", { name: "收起规则库设置" });
  expect(toggle).toHaveTextContent("收起规则库设置");
  fireEvent.click(toggle);
  expect(toggle).toHaveTextContent("展开规则库设置");
  expect(toggle).toHaveAttribute("aria-expanded", "false");
  expect(toggle).not.toHaveAttribute("title");
  expect(open()).toBeVisible();
  fireEvent.click(open()!);
  expect(toggle).toHaveFocus();
  expect(toggle).toHaveAttribute("aria-expanded", "true");
  expect(open()).toBeNull();
});
