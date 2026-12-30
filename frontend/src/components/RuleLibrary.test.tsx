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
    if (path === "/rules/sources?compact=true")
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
    if (path === "/rules/sources?compact=true")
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
    if (path === "/rules/sources?compact=true") return [latest];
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

it("无本地分类时检查成功或失败均不能清理，左侧不重复显示设置入口", async () => {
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
    if (path === "/rules/sources?compact=true") return [source()];
    if (path.startsWith("/rules/categories")) return [];
    if (path === "/rules/check") {
      if (checked) throw new Error("离线");
      checked = true;
      return source();
    }
    throw new Error(path);
  });
  render(<RuleLibrary onClose={vi.fn()} notify={vi.fn()} />);
  const clear = screen.getByRole("button", { name: "清除所有规则库" });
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
  expect(open()).toBeNull();
  fireEvent.click(toggle);
  expect(toggle).toHaveAttribute("aria-expanded", "true");
  expect(open()).toBeNull();
});

it("卡片与复选框共用多选筛选。单独删除保留其他来源、筛选和草稿", async () => {
  const ids = ["v2fly", "metacubex", "blackmatrix7"];
  const categories = ids.map((source, i) => ({
    id: source + ":test",
    source,
    name: "demo" + i,
    version: "one",
    raw: "original",
    loaded: true,
    rule_count: 2,
  }));
  let installed = [...ids];
  const sources = () =>
    ids.map((id) => ({
      id,
      name: id,
      version: installed.includes(id) ? "one" : "",
      category_count: +installed.includes(id),
      loaded_count: +installed.includes(id),
    }));
  mockAPI.mockImplementation(async (path: string, method: string) => {
    if (path === "/rules/sources?compact=true") return sources();
    if (path.startsWith("/rules/categories"))
      return categories.filter((c) => installed.includes(c.source));
    if (path.startsWith("/rules/content"))
      return categories.find((c) => path.endsWith(encodeURIComponent(c.id)));
    if (method === "DELETE" && path === "/rules/sources/metacubex") {
      installed = installed.filter((x) => x !== "metacubex");
      return sources();
    }
    if (path === "/rules/sync") {
      installed = [...ids];
      return sources();
    }
    throw new Error(path);
  });
  render(<RuleLibrary onClose={vi.fn()} notify={vi.fn()} />);
  const click = (name: string | RegExp) =>
    fireEvent.click(screen.getByRole("button", { name }));
  const editor = () => screen.getByRole("textbox", { name: "规则原文编辑区" });
  await screen.findByText("3 个分类");
  click(/^demo0/);
  await waitFor(() => expect(editor()).toHaveValue("original"));
  fireEvent.change(editor(), { target: { value: "draft" } });
  click("筛选 v2fly");
  expect(screen.getByText("1 个分类")).toBeVisible();
  expect(screen.queryByText("demo1")).toBeNull();
  click("规则来源筛选");
  const check = (name: string) => screen.getByRole("checkbox", { name });
  expect(check("v2fly")).toBeChecked();
  fireEvent.click(check("metacubex"));
  expect(screen.getByText("2 个分类")).toBeVisible();
  fireEvent.keyDown(document, { key: "Escape" });
  expect(screen.getByRole("button", { name: "规则来源筛选" })).toHaveAttribute(
    "aria-expanded",
    "false",
  );
  expect(
    screen.getByRole("button", { name: "筛选 metacubex" }),
  ).toHaveAttribute("aria-pressed", "true");
  click("删除 metacubex");
  click("确认删除");
  await screen.findByRole("button", { name: "下载 metacubex" });
  expect(screen.getByText("1 个分类")).toBeVisible();
  expect(editor()).toHaveValue("draft");
  expect(screen.getByRole("button", { name: "筛选 v2fly" })).toHaveAttribute(
    "aria-pressed",
    "true",
  );
  click("下载 metacubex");
  await screen.findByRole("button", { name: "删除 metacubex" });
  click("规则来源筛选");
  expect(check("metacubex")).not.toBeChecked();
  click("取消所有筛选");
  expect(screen.queryByRole("button", { name: "取消所有筛选" })).toBeNull();
  await screen.findByText("3 个分类");
  fireEvent.pointerDown(document.body);
  expect(screen.queryByRole("checkbox")).toBeNull();
});

it("规则原文读取失败可重试同一分类，搜索恢复后清除旧错误", async () => {
  vi.useFakeTimers();
  const category = {
    id: "v2fly:alpha",
    source: "v2fly",
    name: "alpha",
    version: "one",
    raw: "original",
  };
  let reads = 0;
  mockAPI.mockImplementation(async (path: string) => {
    if (path === "/rules/sources?compact=true")
      return [
        {
          id: "v2fly",
          name: "v2fly",
          version: "one",
          category_count: 1,
          loaded_count: 1,
        },
      ];
    if (path === "/rules/categories?q=bad") throw new Error("查询过长");
    if (path.startsWith("/rules/categories")) return [category];
    if (path.startsWith("/rules/content")) {
      if (!reads++) throw new Error("暂时无法读取");
      return category;
    }
    throw new Error(path);
  });
  render(<RuleLibrary onClose={vi.fn()} notify={vi.fn()} />);
  const tick = async () => {
    await act(async () => {
      await vi.advanceTimersByTimeAsync(250);
    });
  };
  await tick();
  const row = screen.getByRole("button", { name: /^alpha/ });
  fireEvent.click(row);
  await tick();
  expect(screen.getByRole("alert")).toHaveTextContent("暂时无法读取");
  fireEvent.click(row);
  await tick();
  expect(screen.getByRole("textbox", { name: "规则原文编辑区" })).toHaveValue(
    "original",
  );
  expect(reads).toBe(2);
  const search = screen.getByRole("textbox", { name: "搜索规则分类" });
  fireEvent.change(search, { target: { value: "bad" } });
  await tick();
  expect(screen.getByRole("alert")).toHaveTextContent("查询过长");
  expect(screen.queryByRole("button", { name: /^alpha/ })).toBeNull();
  fireEvent.change(search, { target: { value: "alpha" } });
  await tick();
  expect(screen.getByRole("button", { name: /^alpha/ })).toBeVisible();
  expect(screen.queryByRole("alert")).toBeNull();
});
