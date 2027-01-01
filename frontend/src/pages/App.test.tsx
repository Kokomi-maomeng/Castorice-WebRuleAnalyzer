import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import App from "./App";
import { defaultSettings } from "../test-settings";
import { APIError, copy } from "../services/api";
import { date } from "../utils/format";
import type { ScanTask } from "../types";
const { mockAPI } = vi.hoisted(() => ({ mockAPI: vi.fn() }));
vi.mock("../services/api", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../services/api")>()),
  api: mockAPI,
  copy: vi.fn(),
}));
const task: ScanTask = {
  id: "saved",
  target_url: "https://example.com",
  status: "completed",
  options: defaultSettings.scan,
  started_at: "2026-10-27T00:00:00Z",
  request_count: 57,
  domain_count: 1,
  ip_count: 0,
  pages: [],
};
class FakeEventSource {
  static OPEN = 1;
  static instances: FakeEventSource[] = [];
  readyState = 1;
  onopen?: () => void;
  onerror?: () => void;
  listener?: (event: { data: string }) => void;
  constructor() {
    FakeEventSource.instances.push(this);
  }
  addEventListener(_name: string, fn: (event: { data: string }) => void) {
    this.listener = fn;
  }
  close = vi.fn();
}
beforeEach(() => {
  localStorage.clear();
  FakeEventSource.instances = [];
  vi.stubGlobal("EventSource", FakeEventSource);
  mockAPI.mockImplementation(
    async (path: string, method?: string, body?: { url: string }) => {
      if (path === "/settings")
        return method === "PUT" ? body : defaultSettings;
      if (path === "/health") return { visible_browser: true };
      if (path === "/scans/target" && body) {
        const input = new URL(
          /^https?:\/\//.test(body.url) ? body.url : "https://" + body.url,
        );
        return {
          host: input.hostname,
          url: input.origin + "/",
          removed_prefix: /^https?:\/\//.test(body.url),
          removed_suffix:
            input.pathname !== "/" || !!input.search || !!input.hash,
        };
      }
      if (path === "/scans") return [task];
      if (path.startsWith("/scans/history?"))
        return { items: [task], total: 1, finished_count: 1 };
      if (path === "/scans/saved") return task;
      if (path.endsWith("/domains"))
        return [
          {
            hostname: "example.com",
            kind: "domain",
            first_seen: task.started_at,
            request_count: 57,
            resource_types: ["Document"],
            request_ids: [],
            source: "browser-observed",
          },
        ];
      if (path.includes("/requests?")) return { items: [], total: 57 };
      return [];
    },
  );
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});
it("语言排在设置首项，预览立即切换，取消后还原且不写入", async () => {
  render(<App />);
  await screen.findByText("等待首次发现");
  fireEvent.click(screen.getByRole("button", { name: "软件设置" }));
  const dialog = await screen.findByRole("dialog", { name: "软件设置" });
  const section = within(dialog).getByRole("button", { name: "语言" });
  expect(dialog.querySelector(".settings-toggle")).toBe(section);
  fireEvent.click(section);
  const group = within(dialog).getByRole("radiogroup", { name: "选择语言" });
  expect(within(group).getByRole("radio", { name: "跟随系统" })).toBeChecked();
  fireEvent.click(within(group).getByRole("radio", { name: "English" }));
  expect(dialog).toHaveAccessibleName("Settings");
  expect(within(dialog).getByRole("button", { name: "Language" })).toBe(
    section,
  );
  expect(
    within(dialog).getByRole("button", { name: "Save settings" }),
  ).toBeVisible();
  fireEvent.click(within(dialog).getByRole("button", { name: "Cancel" }));
  expect(
    await screen.findByRole("button", { name: "软件设置" }),
  ).toBeInTheDocument();
  expect(document.documentElement.lang).toBe("zh-CN");
  expect(mockAPI).not.toHaveBeenCalledWith(
    "/settings",
    "PUT",
    expect.anything(),
  );
});
describe("标题栏", () => {
  it("保留完整名称，点击缩放百分比或快捷键时再展开按钮", async () => {
    render(<App />);
    await screen.findByText("等待首次发现");
    const bar = within(document.querySelector<HTMLElement>(".app-titlebar")!);
    expect(bar.getByText("Castorice-WebRuleAnalyzer")).toBeVisible();
    expect(bar.queryByText("规则分析器")).toBeNull();
    const percentage = bar.getByRole("button", { name: /^缩放 100%/ });
    expect(percentage).toHaveAttribute("aria-expanded", "false");
    expect(bar.queryByRole("button", { name: "放大" })).toBeNull();
    fireEvent.click(percentage);
    fireEvent.click(bar.getByRole("button", { name: "放大" }));
    expect(percentage).toHaveTextContent("110%");
    fireEvent.keyDown(window, { key: "Escape" });
    expect(percentage).toHaveAttribute("aria-expanded", "false");
    fireEvent.keyDown(window, { key: "+", ctrlKey: true });
    expect(percentage).toHaveTextContent("125%");
    expect(percentage).toHaveAttribute("aria-expanded", "true");
    fireEvent.keyDown(window, { key: "-", ctrlKey: true });
    expect(percentage).toHaveTextContent("110%");
    fireEvent.click(percentage);
    expect(percentage).toHaveTextContent("100%");
    expect(percentage).toHaveAttribute("aria-expanded", "false");
    fireEvent.keyDown(window, { key: "=", ctrlKey: true });
    fireEvent.pointerDown(document.body);
    expect(percentage).toHaveAttribute("aria-expanded", "false");
    fireEvent.keyDown(window, { key: "0", ctrlKey: true });
    expect(percentage).toHaveTextContent("100%");
  });
  function wheel(
    target: EventTarget,
    deltaY: number,
    options: WheelEventInit = {},
    time?: number,
  ) {
    const event = new WheelEvent("wheel", {
      bubbles: true,
      cancelable: true,
      ctrlKey: true,
      deltaY,
      ...options,
    });
    if (time !== undefined)
      Object.defineProperty(event, "timeStamp", { value: time });
    target.dispatchEvent(event);
    return event.defaultPrevented;
  }
  it("Ctrl 加滚轮、键盘与按钮共享缩放值，不干扰普通滚动", async () => {
    const { unmount } = render(<App />);
    const item = await screen.findByText("等待首次发现");
    const percentage = screen.getByRole("button", { name: /^缩放 100%/ });
    act(() => {
      expect(wheel(item, 120, { ctrlKey: false })).toBe(false);
      expect(wheel(item, 0, { deltaX: 120 })).toBe(false);
      expect(wheel(item, 120, { altKey: true })).toBe(false);
      expect(wheel(item, 120, { cancelable: false })).toBe(false);
    });
    expect(percentage).toHaveTextContent("100%");
    expect(percentage).toHaveAttribute("aria-expanded", "false");
    act(() => {
      expect(wheel(item, -100)).toBe(true);
    });
    expect(percentage).toHaveAttribute("aria-expanded", "true");
    expect(percentage).toHaveTextContent("110%");
    expect(document.documentElement.style.getPropertyValue("--app-zoom")).toBe(
      "1.1",
    );
    fireEvent.keyDown(window, { key: "+", ctrlKey: true });
    expect(percentage).toHaveTextContent("125%");
    act(() => {
      expect(wheel(item, 100)).toBe(true);
    });
    expect(percentage).toHaveTextContent("110%");
    fireEvent.click(screen.getByRole("button", { name: "缩小" }));
    expect(percentage).toHaveTextContent("100%");
    unmount();
    expect(wheel(window, -100)).toBe(false);
  });
  it("达到两端时仍阻止浏览器缩放，弹窗内不会展开背后的工具", async () => {
    render(<App />);
    await screen.findByText("等待首次发现");
    const percentage = screen.getByRole("button", { name: /^缩放 100%/ });
    fireEvent.click(screen.getByRole("button", { name: "软件设置" }));
    const dialog = await screen.findByRole("dialog", { name: "软件设置" });
    for (const [dy, value] of [
      [-1, "200%"],
      [1, "50%"],
    ] as const) {
      act(() => {
        for (let i = 0; i < 11; i++) {
          expect(
            wheel(dialog, dy, { deltaMode: WheelEvent.DOM_DELTA_LINE }),
          ).toBe(true);
        }
      });
      expect(percentage).toHaveTextContent(value);
      expect(percentage).toHaveAttribute("aria-expanded", "false");
    }
    fireEvent.keyDown(dialog, { key: "0", ctrlKey: true });
    expect(percentage).toHaveTextContent("100%");
  });
  it("连续的小幅滚动合并计步，反向或停顿后立即响应", async () => {
    render(<App />);
    const item = await screen.findByText("等待首次发现");
    const percentage = screen.getByRole("button", { name: /^缩放 100%/ });
    act(() => {
      for (let t = 0; t < 6; t++)
        expect(wheel(item, -10, {}, t * 10)).toBe(true);
    });
    expect(percentage).toHaveTextContent("110%");
    act(() => {
      wheel(item, -10, {}, 60);
    });
    expect(percentage).toHaveTextContent("125%");
    act(() => {
      wheel(item, 2, {}, 70);
    });
    expect(percentage).toHaveTextContent("110%");
    act(() => {
      wheel(item, 2, {}, 400);
    });
    expect(percentage).toHaveTextContent("100%");
  });
  it("工具卡片可以打开设置，也可以点击外部或按 Escape 收起", async () => {
    render(<App />);
    await screen.findByText("等待首次发现");
    const toggle = screen.getByRole("button", { name: "更多工具" });
    fireEvent.click(toggle);
    expect(toggle).toHaveAttribute("aria-expanded", "true");
    fireEvent.keyDown(window, { key: "Escape" });
    expect(toggle).toHaveAttribute("aria-expanded", "false");
    fireEvent.click(toggle);
    fireEvent.pointerDown(document.body);
    expect(toggle).toHaveAttribute("aria-expanded", "false");
    fireEvent.click(toggle);
    fireEvent.click(screen.getByRole("button", { name: "软件设置" }));
    expect(
      await screen.findByRole("dialog", { name: "软件设置" }),
    ).toBeVisible();
    expect(toggle).toHaveAttribute("aria-expanded", "false");
  });
});
describe("重置工作区", () => {
  it("空白工作区内置加载示例，切换不会打开窗口或创建扫描", async () => {
    render(<App />);
    await screen.findByText("等待首次发现");
    const open = vi.spyOn(window, "open");
    const titlebar = within(screen.getByRole("banner"));
    const toggle = titlebar.getByRole("button", { name: "帮助" });
    expect(
      titlebar.getByRole("button", { name: "软件设置" }).nextElementSibling,
    ).toBe(toggle);
    expect(toggle).toHaveTextContent("");
    fireEvent.click(toggle);
    const help = within(screen.getByRole("region", { name: "帮助" }));
    expect(help.getByRole("heading", { name: "采集结果解读" })).toBeVisible();
    expect(help.queryByText("离线示例，不影响当前采集")).toBeNull();
    const question = help.getByRole("button", { name: "怎样找到超时的请求？" });
    fireEvent.click(question);
    expect(question).toHaveAttribute("aria-expanded", "true");
    expect(toggle).toHaveAttribute("aria-expanded", "true");
    expect(document.querySelector("main")).toHaveAttribute("inert");
    expect(help.getAllByRole("radio")[0]).toBeChecked();
    expect(help.getByText("页面和资源均已加载")).toBeVisible();
    for (const [name, result] of [
      ["图片超时", "已访问 1 页"],
      ["样式超时", "已访问 1 页"],
      ["主文档超时", "已访问 0 页"],
      ["正常加载", "已访问 1 页"],
    ]) {
      fireEvent.click(help.getByRole("radio", { name }));
      expect(help.getByText(result)).toBeVisible();
    }
    expect(help.queryByText("超时")).toBeNull();
    expect(open).not.toHaveBeenCalled();
    open.mockRestore();
    expect(
      mockAPI.mock.calls.some(
        ([path, method]) => path === "/scans" && method === "POST",
      ),
    ).toBe(false);
    fireEvent.click(help.getByRole("radio", { name: "主文档超时" }));
    fireEvent.keyDown(window, { key: "Escape" });
    expect(screen.queryByRole("region", { name: "帮助" })).toBeNull();
    expect(document.querySelector("main")).not.toHaveAttribute("inert");
    expect(toggle).toHaveFocus();
    fireEvent.click(toggle);
    expect(help.getByRole("radio", { name: "正常加载" })).toBeChecked();
    expect(question).toHaveAttribute("aria-expanded", "false");
    fireEvent.click(help.getByRole("button", { name: /收起帮助/ }));
    expect(toggle).toHaveAttribute("aria-expanded", "false");
  });
  it("打开历史和重置工作区均保留下次采集的设置", async () => {
    render(<App />);
    await openHistory();
    fireEvent.click(screen.getByRole("button", { name: "软件设置" }));
    const dialog = await screen.findByRole("dialog", { name: "软件设置" });
    fireEvent.click(within(dialog).getByRole("button", { name: "扫描配置" }));
    const modes = within(dialog).getByRole("tablist");
    expect(within(modes).getAllByRole("tab")).toHaveLength(3);
    expect(
      within(dialog).getByRole("textbox", { name: "每页最长观察 / 秒" }),
    ).toBeInTheDocument();
    fireEvent.click(within(modes).getByRole("tab", { name: "深度" }));
    expect(
      within(dialog).getByRole("textbox", { name: "探索深度" }),
    ).toBeInTheDocument();
    fireEvent.click(within(modes).getByRole("tab", { name: "自行交互" }));
    expect(
      within(dialog).queryByRole("textbox", { name: "每页最长观察 / 秒" }),
    ).toBeNull();
    fireEvent.change(
      within(dialog).getByRole("textbox", { name: "总时长 / 秒" }),
      {
        target: { value: 200 },
      },
    );
    fireEvent.click(within(dialog).getByRole("button", { name: "保存设置" }));
    await waitFor(() => expect(dialog).not.toBeInTheDocument());
    expect(screen.queryByText(/下次 ·|本次 ·/)).toBeNull();
    expect(screen.getByRole("button", { name: "开始采集" })).toBeEnabled();
    const status = screen.getByRole("button", { name: "扫描完成" });
    fireEvent.click(status);
    const times = await screen.findByRole("region", { name: "采集时间详情" });
    expect(times.lastElementChild).toHaveTextContent(
      `本次 · 快速 · ${task.options.max_seconds}s 上限`,
    );
    expect(times).not.toHaveTextContent("200s");
    fireEvent.click(status);
    await openHistory();
    expect(screen.getByRole("radio", { name: "自行交互" })).toBeChecked();
    fireEvent.change(screen.getByRole("textbox", { name: "要分析的网站" }), {
      target: { value: "example.com" },
    });
    fireEvent.click(screen.getByRole("button", { name: "重置工作区" }));
    await screen.findByText("等待首次发现");
    expect(screen.getByRole("textbox", { name: "要分析的网站" })).toHaveValue(
      "",
    );
    expect(screen.getByRole("radio", { name: "自行交互" })).toBeChecked();
    expect(screen.queryByText(/下次 ·|本次 ·/)).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "软件设置" }));
    expect(
      await screen.findByRole("button", { name: "扫描配置" }),
    ).toHaveAttribute("aria-expanded", "true");
    expect(
      await screen.findByRole("textbox", { name: "总时长 / 秒" }),
    ).toHaveValue("200");
  });

  async function openHistory() {
    fireEvent.click(screen.getByRole("button", { name: "扫描历史" }));
    fireEvent.click(
      await screen.findByRole("button", { name: "打开历史 example.com" }),
    );
    return screen.findByRole("button", { name: "example.com" });
  }

  it("根据当前结果和输入即时切换重新采集，清空工作区后恢复开始采集", async () => {
    render(<App />);
    await openHistory();
    const input = screen.getByRole("textbox", { name: "要分析的网站" });
    const action = () =>
      screen.getByRole("button", { name: /^(开始|重新)采集$/ });
    expect(action()).toHaveTextContent("重新采集");
    fireEvent.click(screen.getByRole("radio", { name: "深度" }));
    expect(action()).toHaveTextContent("开始采集");
    fireEvent.change(input, { target: { value: "other.example.com" } });
    fireEvent.click(screen.getByRole("radio", { name: "快速" }));
    expect(action()).toHaveTextContent("开始采集");
    fireEvent.change(input, { target: { value: "example.com" } });
    expect(action()).toHaveTextContent("重新采集");
    fireEvent.click(screen.getByRole("radio", { name: "自行交互" }));
    expect(action()).toHaveTextContent("开始采集");
    fireEvent.click(screen.getByRole("radio", { name: "快速" }));
    expect(action()).toHaveTextContent("重新采集");
    for (const [value, label] of [
      ["other.example.com", "开始采集"],
      ["example.com", "重新采集"],
      ["https://example.com:8443", "开始采集"],
      ["https://EXAMPLE.COM:443/", "重新采集"],
      ["http://example.com", "开始采集"],
    ]) {
      fireEvent.change(input, { target: { value } });
      expect(action()).toHaveTextContent(label);
    }
    fireEvent.blur(input);
    await waitFor(() => expect(input).toHaveValue("example.com"));
    expect(action()).toHaveTextContent("开始采集");
    fireEvent.change(input, { target: { value: "" } });
    expect(action()).toBeDisabled();
    fireEvent.change(input, { target: { value: "example.com" } });
    expect(action()).toHaveTextContent("重新采集");
    fireEvent.click(screen.getByRole("button", { name: "重置工作区" }));
    expect(input).toHaveAttribute("readonly");
    expect(action()).toBeDisabled();
    await screen.findByText("等待首次发现");
    expect(input).not.toHaveAttribute("readonly");
    fireEvent.change(input, { target: { value: "example.com" } });
    expect(action()).toHaveTextContent("开始采集");
  });

  it("启动时忽略上一版保存的任务，历史仍可打开", async () => {
    localStorage.setItem("castorice.lastScan", task.id);
    render(<App />);
    await waitFor(() =>
      expect(screen.getByRole("button", { name: "重置工作区" })).toBeEnabled(),
    );
    expect(screen.getByRole("textbox", { name: "要分析的网站" })).toHaveValue(
      "",
    );
    expect(screen.getByText("等待首次发现")).toBeInTheDocument();
    expect(mockAPI).not.toHaveBeenCalledWith("/scans/saved");
    expect(screen.queryByRole("button", { name: "就绪" })).toBeNull();
    expect(
      document.querySelector(".analysis-status .disclosure-arrow"),
    ).toBeNull();
    await openHistory();
  });

  it("运行记录与时间卡片使用当前历史任务的数据，点击整行复制该页面地址", async () => {
    const original = mockAPI.getMockImplementation()!;
    const url = "https://example.com/guide";
    const saved = {
      ...task,
      end_reason: "completed",
      ended_at: "2026-10-27T00:00:10Z",
      current_page: url,
      main_status: 200,
      favicons: ["cG5n"],
      current_favicon: 1,
      pages: [{ url, status: "visited", visits: 3, favicon: 1 }],
      summary: {
        responded: 2,
        connection_failed: 0,
        timed_out: 0,
        http_error: 0,
        unfinished: 0,
        visited_pages: 1,
        failed_pages: 0,
        blocked_pages: 0,
        pending_pages: 0,
      },
    };
    mockAPI.mockImplementation((path: string, ...args: unknown[]) => {
      if (path.startsWith("/scans/history?"))
        return Promise.resolve({ items: [saved], total: 1, finished_count: 1 });
      if (path === "/scans/saved") return Promise.resolve(saved);
      return original(path, ...args);
    });
    vi.mocked(copy).mockResolvedValue(undefined);
    render(<App />);
    await screen.findByText("等待首次发现");
    await openHistory();
    expect(screen.getByRole("tab", { name: "运行记录" })).toHaveAttribute(
      "aria-selected",
      "true",
    );
    expect(screen.queryByRole("tab", { name: "帮助" })).toBeNull();
    expect(document.querySelectorAll(".analysis-metric")).toHaveLength(5);
    expect(document.querySelector(".current-page img")).toHaveAttribute(
      "src",
      "data:image/png;base64,cG5n",
    );
    expect(screen.getByText("HTTP 200")).toBeVisible();
    const status = screen.getByRole("button", { name: "扫描完成" });
    fireEvent.pointerDown(status);
    expect(document.querySelector(".workspace")).toHaveAttribute(
      "data-mobile-panel",
      "analysis",
    );
    expect(status).toHaveAttribute("aria-expanded", "false");
    expect(status.querySelector(".disclosure-arrow")).toBeInTheDocument();
    fireEvent.click(status);
    const times = await screen.findByRole("region", { name: "采集时间详情" });
    expect(status).toHaveAttribute("aria-expanded", "true");
    expect(status).toHaveAttribute("aria-controls", times.id);
    expect(times).toHaveTextContent(date(saved.started_at));
    expect(times).toHaveTextContent(date(saved.ended_at));
    fireEvent.click(status);
    expect(status).toHaveAttribute("aria-expanded", "false");
    fireEvent.click(status);
    fireEvent.keyDown(times, { key: "Escape" });
    expect(status).toHaveAttribute("aria-expanded", "false");
    fireEvent.click(await screen.findByRole("tab", { name: /已访问页面/ }));
    const button = await screen.findByRole("button", {
      name: "复制页面链接 " + url,
    });
    const row = button.closest("tr")!;
    expect(row.querySelector("img")).toHaveAttribute(
      "src",
      "data:image/png;base64,cG5n",
    );
    fireEvent.click(within(row).getByText("3"));
    expect(copy).toHaveBeenCalledExactlyOnceWith(url);
    expect(await screen.findByText("页面链接已复制")).toBeVisible();
    fireEvent.click(screen.getByRole("button", { name: "帮助" }));
    expect(screen.getByRole("region", { name: "帮助" })).toBeVisible();
    fireEvent.click(screen.getByRole("button", { name: "帮助" }));
    expect(screen.getByRole("tab", { name: /已访问页面/ })).toHaveAttribute(
      "aria-selected",
      "true",
    );
  });

  it("从已打开的页面筛选超时资源，仍能看到响应状态码", async () => {
    const original = mockAPI.getMockImplementation()!;
    const saved = {
      ...task,
      end_reason: "completed",
      main_status: 200,
      pages: [{ url: task.target_url, status: "visited", visits: 1 }],
      summary: {
        responded: 2,
        connection_failed: 1,
        timed_out: 1,
        http_error: 0,
        unfinished: 0,
        visited_pages: 1,
        failed_pages: 0,
        blocked_pages: 0,
        pending_pages: 0,
      },
    };
    mockAPI.mockImplementation((path: string, ...args: unknown[]) => {
      if (path.startsWith("/scans/history?"))
        return Promise.resolve({ items: [saved], total: 1, finished_count: 1 });
      if (path === "/scans/saved") return Promise.resolve(saved);
      if (path.includes("/requests?") && path.includes("status=timed_out"))
        return Promise.resolve({
          items: [
            {
              id: "image",
              time: task.started_at,
              hostname: "example.com",
              method: "GET",
              resource_type: "Image",
              status_code: 200,
              state: "timed_out",
              failure: "达到导航时限",
            },
          ],
          total: 1,
        });
      return original(path, ...args);
    });
    render(<App />);
    await openHistory();
    fireEvent.click(
      await screen.findByRole("button", {
        name: "页面已打开 · 1 个资源超时，查看超时请求",
      }),
    );
    const state = await screen.findByText("200 · 超时");
    expect(
      screen.getByRole("tab", { name: /已访问页面 \(1\)/ }),
    ).toBeInTheDocument();
    fireEvent.click(state);
    const detail = await screen.findByRole("dialog", { name: "请求详情" });
    expect(within(detail).getByText("达到导航时限")).toBeInTheDocument();
    expect(within(detail).getByText("超时")).toBeInTheDocument();
  });

  it("旧版脱敏历史保留结果，输入框等待重新填写域名", async () => {
    const original = mockAPI.getMockImplementation()!;
    const old = {
      ...task,
      target_url: "https://example.com/path?item=%5BREDACTED%5D",
      target_redacted: true,
    };
    mockAPI.mockImplementation((path: string, ...args: unknown[]) =>
      path.startsWith("/scans/history?")
        ? Promise.resolve({ items: [old], total: 1, finished_count: 1 })
        : path === "/scans/saved"
          ? Promise.resolve(old)
          : original(path, ...args),
    );
    render(<App />);
    await openHistory();
    expect(screen.getByRole("textbox", { name: "要分析的网站" })).toHaveValue(
      "",
    );
    expect(screen.getByText(/历史域名 example.com/)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "开始采集" })).toBeDisabled();
  });

  it("从输入框提示新地址的 DNS 错误并保留上次结果", async () => {
    const original = mockAPI.getMockImplementation()!;
    mockAPI.mockImplementation(
      (path: string, method?: string, ...args: unknown[]) => {
        if (path === "/scans" && method === "POST")
          return Promise.reject(
            new APIError("系统解析返回回环地址", 400, "dns_non_public", {
              code: "dns_non_public",
              stage: "safety",
              message: "系统解析返回回环地址",
              hint: "请运行网络诊断",
            }),
          );
        return original(path, method, ...args);
      },
    );
    render(<App />);
    await openHistory();
    fireEvent.change(screen.getByRole("textbox", { name: "要分析的网站" }), {
      target: { value: "target.example.net" },
    });
    fireEvent.submit(screen.getByRole("textbox", { name: "要分析的网站" }));
    fireEvent.click(
      await screen.findByRole("button", { name: "查看地址问题" }),
    );
    expect(await screen.findByRole("tooltip")).toHaveTextContent(
      /解析到了非公网地址/,
    );
    expect(screen.queryByText("请运行网络诊断")).toBeNull();
    expect(screen.queryByRole("alert")).toBeNull();
    expect(
      screen.getByRole("button", { name: "example.com" }),
    ).toBeInTheDocument();
    expect(screen.queryByText(/结果来源：/)).not.toBeInTheDocument();
  });

  it("查看历史时网址栏始终显示活动任务，支持返回和停止", async () => {
    const live = {
      ...task,
      id: "live",
      target_url: "live.example",
      status: "running",
    };
    const original = mockAPI.getMockImplementation()!;
    mockAPI.mockImplementation((path: string, ...args: unknown[]) =>
      path.startsWith("/scans/history?")
        ? Promise.resolve({ items: [live, task], total: 2, finished_count: 1 })
        : path === "/scans"
          ? Promise.resolve([live, task])
          : path === "/scans/active" || path === "/scans/live"
            ? Promise.resolve(live)
            : original(path, ...args),
    );
    render(<App />);
    await screen.findByRole("button", { name: "停止采集" });
    const input = screen.getByRole("textbox", { name: "要分析的网站" });
    const field = within(input.closest<HTMLElement>(".scan-address")!);
    const back = () => field.getByRole("button", { name: "返回运行中的采集" });
    expect(input).toHaveValue("live.example");
    fireEvent.click(back());
    await screen.findByText("正在采集");
    expect(screen.queryByText("返回运行中的采集")).toBeNull();
    const progress = field.getByRole("progressbar", { name: "采集进行中" });
    expect(screen.getAllByRole("progressbar")).toHaveLength(1);
    const old = FakeEventSource.instances.at(-1)!;
    await openHistory();
    expect(old.close).toHaveBeenCalledOnce();
    old.listener?.({ data: JSON.stringify(live) });
    expect(screen.getByText("扫描完成")).toBeInTheDocument();
    expect(input).toHaveAttribute("readonly");
    expect(input).toHaveValue("live.example");
    expect(screen.queryByText(/另一个任务正在采集|有任务正在采集/)).toBeNull();
    expect(progress).toBeInTheDocument();
    fireEvent.paste(input, {
      clipboardData: { getData: () => "ignored.example" },
    });
    expect(input).toHaveValue("live.example");
    fireEvent.click(back());
    await screen.findByText("正在采集");
    expect(screen.queryByText("返回运行中的采集")).toBeNull();
    expect(input).toHaveValue("live.example");
    await openHistory();
    expect(back()).toBeEnabled();
    expect(screen.getByRole("button", { name: "重置工作区" })).toBeDisabled();
    fireEvent.click(screen.getByRole("button", { name: "停止采集" }));
    await waitFor(() =>
      expect(mockAPI).toHaveBeenCalledWith("/scans/live/stop", "POST"),
    );
  });
  it("打开已结束历史时直接保留结束原因，即使结果读取较慢也不插入实时补取提示", async () => {
    const saved = { ...task, end_reason: "completed" };
    let release!: () => void;
    const wait = new Promise<void>((resolve) => {
      release = resolve;
    });
    const original = mockAPI.getMockImplementation()!;
    mockAPI.mockImplementation(async (path: string, ...args: unknown[]) => {
      if (path.startsWith("/scans/history?"))
        return { items: [saved], total: 1, finished_count: 1 };
      if (path === "/scans/saved") return saved;
      if (path.endsWith("/domains")) await wait;
      return original(path, ...args);
    });
    render(<App />);
    fireEvent.click(await screen.findByRole("button", { name: "扫描历史" }));
    fireEvent.click(
      await screen.findByRole("button", { name: "打开历史 example.com" }),
    );
    await screen.findByText("完成当前扫描队列");
    await waitFor(() =>
      expect(
        mockAPI.mock.calls.some(([path]) => path.endsWith("/domains")),
      ).toBe(true),
    );
    expect(screen.queryByText(/正在补取/)).toBeNull();
    expect(FakeEventSource.instances).toHaveLength(0);
    await act(async () => release());
    await screen.findByRole("button", { name: "example.com" });
    expect(screen.getByText("完成当前扫描队列")).toBeInTheDocument();
  });
  it("清空结果、计数与筛选，刷新后仍为空且可打开保留的历史", async () => {
    const view = render(<App />);
    await openHistory();
    fireEvent.click(screen.getByRole("button", { name: "搜索域名" }));
    fireEvent.change(screen.getByRole("textbox", { name: "搜索域名" }), {
      target: { value: "missing" },
    });
    fireEvent.click(screen.getByRole("button", { name: "重置工作区" }));
    await screen.findByText("等待首次发现");
    expect(screen.getByRole("textbox", { name: "要分析的网站" })).toHaveValue(
      "",
    );
    expect(screen.queryByRole("textbox", { name: "搜索域名" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "搜索域名" }));
    expect(screen.getByRole("textbox", { name: "搜索域名" })).toHaveValue("");
    expect(screen.getByRole("tab", { name: "网络请求" })).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "预览与导出规则" }),
    ).toBeDisabled();
    view.unmount();
    render(<App />);
    await waitFor(() =>
      expect(screen.getByRole("button", { name: "重置工作区" })).toBeEnabled(),
    );
    expect(screen.getByText("等待首次发现")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "扫描历史" }));
    fireEvent.click(
      await screen.findByRole("button", { name: "打开历史 example.com" }),
    );
    await screen.findByRole("button", { name: "example.com" });
    expect(
      mockAPI.mock.calls.every(([, method]) => !method || method === "GET"),
    ).toBe(true);
  });
  it("清空输入框回车同样恢复初始页面", async () => {
    render(<App />);
    await openHistory();
    const input = screen.getByRole("textbox", { name: "要分析的网站" });
    fireEvent.change(input, { target: { value: "  " } });
    fireEvent.keyDown(input, { key: "Enter" });
    await screen.findByText("等待首次发现");
    expect(input).toHaveValue("");
  });
  it("采集中禁止清空，以免丢失停止入口", async () => {
    const running = { ...task, status: "running" };
    const original = mockAPI.getMockImplementation()!;
    mockAPI.mockImplementation((path: string, ...args: unknown[]) =>
      path === "/scans/active"
        ? Promise.resolve(running)
        : original(path, ...args),
    );
    render(<App />);
    await screen.findByRole("button", { name: "停止采集" });
    expect(screen.getByRole("button", { name: "重置工作区" })).toBeDisabled();
  });
  it("启动请求完成时保留等待期间选择的分析面板", async () => {
    let respond: ((value: ScanTask) => void) | undefined;
    const pending = new Promise<ScanTask>((resolve) => {
      respond = resolve;
    });
    const original = mockAPI.getMockImplementation()!;
    mockAPI.mockImplementation(
      (path: string, method?: string, ...args: unknown[]) =>
        path === "/scans" && method === "POST"
          ? pending
          : original(path, method, ...args),
    );
    const view = render(<App />);
    const address = await screen.findByRole("textbox", {
      name: "要分析的网站",
    });
    fireEvent.change(address, { target: { value: "example.com" } });
    fireEvent.submit(address);
    await waitFor(() =>
      expect(
        mockAPI.mock.calls.some(
          ([path, method]) => path === "/scans" && method === "POST",
        ),
      ).toBe(true),
    );
    fireEvent.click(screen.getByRole("button", { name: "实时分析" }));
    respond?.(task);
    await screen.findByText("扫描完成");
    expect(view.container.querySelector(".workspace")).toHaveAttribute(
      "data-mobile-panel",
      "analysis",
    );
  });
  it("已经处于空工作区时再次清空，也会重置新输入的面板搜索", async () => {
    localStorage.setItem("castorice.lastScan", "");
    render(<App />);
    await waitFor(() =>
      expect(screen.getByRole("button", { name: "重置工作区" })).toBeEnabled(),
    );
    fireEvent.click(screen.getByRole("button", { name: "搜索域名" }));
    fireEvent.change(screen.getByRole("textbox", { name: "搜索域名" }), {
      target: { value: "temporary" },
    });
    fireEvent.click(screen.getByRole("button", { name: "重置工作区" }));
    await waitFor(() =>
      expect(screen.queryByRole("textbox", { name: "搜索域名" })).toBeNull(),
    );
    fireEvent.click(screen.getByRole("button", { name: "搜索域名" }));
    expect(screen.getByRole("textbox", { name: "搜索域名" })).toHaveValue("");
    expect(screen.getByText("等待首次发现")).toBeInTheDocument();
  });
});

it("清理粘贴地址并保留实际连接协议和端口", async () => {
  const original = mockAPI.getMockImplementation()!;
  const saved = {
    ...task,
    target_url: "example.com",
    target_scheme: "http",
    target_port: "8080",
  };
  mockAPI.mockImplementation(
    (path: string, method?: string, ...args: unknown[]) =>
      (path === "/scans" && method === "POST") || path === "/scans/saved"
        ? Promise.resolve(saved)
        : original(path, method, ...args),
  );
  render(<App />);
  const input = await screen.findByRole("textbox", { name: "要分析的网站" });
  fireEvent.paste(input, {
    clipboardData: { getData: () => "http://example.com:8080/path?test=value" },
  });
  await screen.findByText("已自动清除前缀、路径或参数");
  expect(input).toHaveValue("example.com");
  fireEvent.submit(input);
  await screen.findByRole("button", { name: "重新采集" });
  fireEvent.change(input, { target: { value: "http://example.com:8081" } });
  expect(screen.getByRole("button", { name: "开始采集" })).toBeEnabled();
  fireEvent.change(input, { target: { value: "example.com" } });
  fireEvent.click(screen.getByRole("button", { name: "重新采集" }));
  const scan = [
    "/scans",
    "POST",
    {
      url: "http://example.com:8080/",
      options: defaultSettings.scan,
      root_only: true,
    },
  ];
  await waitFor(() =>
    expect(
      mockAPI.mock.calls.filter(
        ([path, method]) => path === "/scans" && method === "POST",
      ),
    ).toEqual([scan, scan]),
  );
});

it("主界面按顺序记住最后选择的扫描模式，重启保留模式和空白工作区", async () => {
  const original = mockAPI.getMockImplementation()!;
  const writes: string[] = [];
  let release: () => void;
  const first = new Promise<void>((resolve) => {
    release = resolve;
  });
  mockAPI.mockImplementation(
    async (path: string, method?: string, body?: { mode: string }) => {
      if (path === "/settings/scan-mode") {
        expect(method).toBe("PUT");
        writes.push(body!.mode);
        if (writes.length === 1) await first;
        return body;
      }
      if (path === "/settings" && writes.length) {
        return {
          ...defaultSettings,
          scan: { ...defaultSettings.scan, mode: writes.at(-1) },
        };
      }
      return original(path, method, body);
    },
  );
  const view = render(<App />);
  expect(await screen.findByRole("radio", { name: "快速" })).toBeChecked();
  fireEvent.click(screen.getByRole("radio", { name: "深度" }));
  fireEvent.click(screen.getByRole("radio", { name: "自行交互" }));
  expect(screen.getByRole("radio", { name: "自行交互" })).toBeChecked();
  await waitFor(() => expect(writes).toEqual(["explore"]));
  release!();
  await waitFor(() => expect(writes).toEqual(["explore", "interactive"]));
  expect(mockAPI).not.toHaveBeenCalledWith(
    "/settings",
    "PUT",
    expect.anything(),
  );
  view.unmount();
  render(<App />);
  expect(await screen.findByRole("radio", { name: "自行交互" })).toBeChecked();
  expect(screen.getByRole("textbox", { name: "要分析的网站" })).toHaveValue("");
  expect(screen.getByRole("button", { name: "开始采集" })).toBeDisabled();
});

it("保存模式失败时给出提示，仍能切换并再次保存", async () => {
  render(<App />);
  const deep = await screen.findByRole("radio", { name: "深度" });
  mockAPI.mockRejectedValueOnce(new Error("offline"));
  fireEvent.click(deep);
  expect(await screen.findByText(/扫描模式未能保存/)).toBeInTheDocument();
  expect(deep).toBeChecked();
  fireEvent.click(screen.getByRole("radio", { name: "快速" }));
  await waitFor(() =>
    expect(mockAPI).toHaveBeenCalledWith("/settings/scan-mode", "PUT", {
      mode: "quick",
    }),
  );
});

it("在软件设置切换各模式参数，从标题栏单独打开网络诊断", async () => {
  render(<App />);
  expect(screen.queryByRole("button", { name: "高级配置" })).toBeNull();
  const modes = within(
    await screen.findByRole("radiogroup", { name: "扫描模式" }),
  );
  const quick = modes.getByRole("radio", { name: "快速" });
  const depth = modes.getByRole("radio", { name: "深度" });
  expect(modes.getAllByRole("radio")).toHaveLength(3);
  expect(quick).toBeChecked();
  fireEvent.click(depth);
  expect(quick).not.toBeChecked();
  expect(depth).toBeChecked();
  fireEvent.click(quick);
  const modeHint = await screen.findByText(/加载一个页面，短暂观察/);
  const settings = await screen.findByRole("button", { name: "软件设置" });
  const networkButton = screen.getByRole("button", { name: "网络诊断" });
  const actions = within(screen.getByRole("banner")).getAllByRole("button");
  expect(actions[actions.indexOf(networkButton) + 1]).toBe(settings);
  fireEvent.click(settings);
  const config = await screen.findByRole("dialog", { name: "软件设置" });
  await waitFor(() => expect(modeHint).not.toBeInTheDocument());
  const panel = within(config);
  expect(panel.queryByRole("button", { name: "网络诊断" })).toBeNull();
  fireEvent.click(panel.getByRole("button", { name: "扫描配置" }));
  expect(panel.getByLabelText("每页最长观察 / 秒")).toBeInTheDocument();
  expect(panel.queryByLabelText("探索深度")).toBeNull();
  expect(panel.queryByLabelText("最多页面")).toBeNull();
  const browserHelp = panel.getByRole("button", {
    name: "查看显示受控浏览器说明",
  });
  fireEvent.mouseOver(browserHelp);
  const tooltip = await screen.findByRole("tooltip");
  expect(tooltip).toHaveTextContent("自行交互始终显示窗口");
  expect(tooltip.querySelector(".MuiTooltip-arrow")).toBeNull();
  fireEvent.mouseLeave(browserHelp);
  fireEvent.click(panel.getByRole("tab", { name: "深度" }));
  expect(panel.getByRole("tabpanel", { name: "深度" })).toHaveTextContent(
    "同源链接",
  );
  expect(panel.getByLabelText("探索深度")).toBeInTheDocument();
  expect(panel.getByLabelText("最多页面")).toBeInTheDocument();
  const pages = panel.getByLabelText("最多页面");
  fireEvent.change(pages, { target: { value: "" } });
  fireEvent.blur(pages);
  expect(pages).toBeInvalid();
  fireEvent.change(pages, { target: { value: "2" } });
  expect(pages).toBeValid();
  fireEvent.click(panel.getByRole("tab", { name: "自行交互" }));
  expect(panel.getByLabelText("最多页面")).toBeInTheDocument();
  expect(panel.queryByLabelText("每页最长观察 / 秒")).toBeNull();
  await waitFor(() =>
    expect(panel.queryByLabelText("显示受控浏览器")).toBeNull(),
  );
  expect(
    panel.queryByRole("button", { name: "查看显示受控浏览器说明" }),
  ).toBeNull();
  fireEvent.click(panel.getByRole("button", { name: "关闭设置" }));
  await waitFor(() => expect(config).not.toBeInTheDocument());
  fireEvent.click(networkButton);
  const network = await screen.findByRole("dialog", { name: "网络诊断" });
  expect(
    within(network).getByRole("button", { name: "用于下次扫描" }),
  ).toBeEnabled();
  fireEvent.click(
    within(network).getByRole("button", { name: "关闭网络诊断" }),
  );
  await waitFor(() => expect(network).not.toBeInTheDocument());
});

describe("软件设置分区", () => {
  async function openSettings() {
    await screen.findByRole("textbox", { name: "要分析的网站" });
    fireEvent.click(screen.getByRole("button", { name: "软件设置" }));
    const dialog = await screen.findByRole("dialog", { name: "软件设置" });
    const panel = within(dialog);
    const click = (name: string) =>
      fireEvent.click(panel.getByRole("button", { name }));
    return { dialog, panel, click };
  }

  it("窗口内重开设置保留展开项和主题子项，重启后全部收起", async () => {
    const app = render(<App />);
    const initial = await openSettings();
    expect(
      initial.dialog.querySelectorAll('.settings-toggle[aria-expanded="true"]'),
    ).toHaveLength(0);
    initial.click("语言");
    initial.click("主题风格");
    initial.click("主题色彩");
    initial.click("取消");
    const again = await openSettings();
    for (const name of ["语言", "主题风格", "主题色彩"])
      expect(again.panel.getByRole("button", { name })).toHaveAttribute(
        "aria-expanded",
        "true",
      );
    expect(
      again.panel.getByRole("button", { name: "显示模式" }),
    ).toHaveAttribute("aria-expanded", "false");
    again.click("语言");
    again.click("关闭设置");
    expect(
      (await openSettings()).panel.getByRole("button", { name: "语言" }),
    ).toHaveAttribute("aria-expanded", "false");
    app.unmount();
    render(<App />);
    const restarted = await openSettings();
    expect(
      restarted.dialog.querySelectorAll(
        '.settings-toggle[aria-expanded="true"]',
      ),
    ).toHaveLength(0);
    restarted.click("主题风格");
    expect(
      restarted.panel.getByRole("button", { name: "主题色彩" }),
    ).toHaveAttribute("aria-expanded", "false");
  });

  it("折叠保留草稿，保存时展开有错误的分区", async () => {
    render(<App />);
    const { panel, click } = await openSettings();
    expect(panel.getByRole("button", { name: "扫描配置" })).toHaveAttribute(
      "aria-expanded",
      "false",
    );
    expect(panel.queryByRole("tablist")).toBeNull();
    click("扫描配置");
    const timer = panel.getByRole("textbox", { name: "总时长 / 秒" });
    fireEvent.change(timer, { target: { value: "0" } });
    click("扫描配置");
    expect(panel.queryByRole("tablist")).toBeNull();
    click("保存设置");
    expect(panel.getByRole("alert")).toHaveTextContent("请修正「总时长 / 秒」");
    await waitFor(() => expect(timer).toHaveFocus());
    fireEvent.change(timer, { target: { value: "90" } });
    click("数据与日志");
    expect(panel.queryByRole("button", { name: "打开数据目录" })).toBeNull();
    expect(panel.queryByRole("button", { name: "打开导出目录" })).toBeNull();
    const limit = panel.getByRole("textbox", {
      name: "每个新任务保留的日志条数",
    });
    fireEvent.change(limit, { target: { value: "100001" } });
    click("数据与日志");
    expect(panel.queryByRole("combobox", { name: "默认导出格式" })).toBeNull();
    click("保存设置");
    await waitFor(() => expect(limit).toHaveFocus());
    expect(mockAPI).not.toHaveBeenCalledWith(
      "/settings",
      "PUT",
      expect.anything(),
    );
    expect(timer).toHaveValue("90");
    fireEvent.change(limit, { target: { value: "0" } });
    fireEvent.mouseDown(panel.getByRole("combobox", { name: "默认导出格式" }));
    fireEvent.click(await screen.findByRole("option", { name: "纯域名 TXT" }));
    expect(
      panel.getByRole("textbox", { name: "策略组名称" }),
    ).toHaveAccessibleDescription("仅用于 Clash / Mihomo YAML");
    fireEvent.change(panel.getByRole("textbox", { name: "策略组名称" }), {
      target: { value: "TEST" },
    });
    expect(
      panel.getByRole("combobox", { name: "默认显示日志级别" }),
    ).toHaveTextContent("INFO");
    click("数据与日志");
    click("保存设置");
    await waitFor(() =>
      expect(mockAPI).toHaveBeenCalledWith(
        "/settings",
        "PUT",
        expect.objectContaining({
          policy: "TEST",
          export_format: "domains",
          task_event_limit: 0,
          scan: expect.objectContaining({ max_seconds: 90 }),
        }),
      ),
    );
  });

  it("主题可预览、取消并保存，旧版设置默认使用鸢尾紫", async () => {
    render(<App />);
    const { dialog, panel, click } = await openSettings();
    click("主题风格");
    expect(panel.getByRole("button", { name: "显示模式" })).toHaveAttribute(
      "aria-expanded",
      "false",
    );
    click("显示模式");
    click("主题色彩");
    const swatches = panel.getByRole("radiogroup", { name: "主题色彩" });
    expect(within(swatches).getAllByRole("radio")).toHaveLength(10);
    expect(panel.getByRole("radio", { name: "鸢尾紫" })).toBeChecked();
    fireEvent.click(panel.getByRole("radio", { name: "深色" }));
    fireEvent.click(panel.getByRole("radio", { name: "海湾蓝" }));
    click("主题色彩");
    expect(panel.queryByRole("radio", { name: "海湾蓝" })).toBeNull();
    expect(panel.getByRole("radio", { name: "深色" })).toBeChecked();
    click("取消");
    await waitFor(() => expect(dialog).not.toBeInTheDocument());
    expect(mockAPI).not.toHaveBeenCalledWith(
      "/settings",
      "PUT",
      expect.anything(),
    );
    const next = await openSettings();
    expect(
      next.panel.getByRole("button", { name: "主题风格" }),
    ).toHaveAttribute("aria-expanded", "true");
    expect(
      next.panel.getByRole("button", { name: "主题色彩" }),
    ).toHaveAttribute("aria-expanded", "false");
    next.click("主题色彩");
    expect(next.panel.getByRole("radio", { name: "浅色" })).toBeChecked();
    expect(next.panel.getByRole("radio", { name: "鸢尾紫" })).toBeChecked();
    fireEvent.click(next.panel.getByRole("radio", { name: "跟随系统" }));
    fireEvent.click(next.panel.getByRole("radio", { name: "深海青" }));
    next.click("保存设置");
    await waitFor(() => expect(next.dialog).not.toBeInTheDocument());
    expect(mockAPI).toHaveBeenCalledWith(
      "/settings",
      "PUT",
      expect.objectContaining({ theme: "system", theme_color: "teal" }),
    );
    expect(
      (await openSettings()).panel.getByRole("button", { name: "主题风格" }),
    ).toHaveAccessibleDescription("跟随系统 · 深海青");
  });

  it("清理会话不提交设置，项目链接在新窗口打开", async () => {
    render(<App />);
    const { panel, click } = await openSettings();
    expect(panel.getByRole("link", { name: "MIT 许可证" })).toHaveAttribute(
      "href",
      "https://opensource.org/license/mit",
    );
    const project = panel.getByRole("link", { name: "GitHub 项目" });
    expect(project).toHaveAttribute(
      "href",
      "https://github.com/Kokomi-maomeng/Castorice-WebRuleAnalyzer",
    );
    expect(project).toHaveAttribute("target", "_blank");
    expect(project).toHaveAttribute("rel", "noopener noreferrer");
    expect(panel.queryByRole("combobox", { name: "采集浏览器" })).toBeNull();
    click("浏览器与会话");
    expect(
      panel.getByRole("combobox", { name: "采集浏览器" }),
    ).toHaveTextContent("自动选择");
    click("清理残留会话");
    await waitFor(() =>
      expect(mockAPI).toHaveBeenCalledWith("/browser/sessions", "DELETE"),
    );
    expect(mockAPI).not.toHaveBeenCalledWith(
      "/settings",
      "PUT",
      expect.anything(),
    );
  });
});

it("开源规则库在同一弹窗内展开设置，软件设置没有规则库入口", async () => {
  render(<App />);
  fireEvent.click(screen.getByRole("button", { name: "软件设置" }));
  const settings = await screen.findByRole("dialog", { name: /软件设置/ });
  const browserHeading = within(settings).getByText("浏览器与会话");
  expect(
    browserHeading.compareDocumentPosition(
      within(settings).getByText("扫描配置"),
    ) & Node.DOCUMENT_POSITION_PRECEDING,
  ).toBeTruthy();
  expect(
    within(settings).queryByRole("button", { name: /规则库|规则缓存/ }),
  ).toBeNull();
  fireEvent.click(within(settings).getByRole("button", { name: "关闭设置" }));
  await waitFor(() => expect(settings).not.toBeInTheDocument());
  fireEvent.click(screen.getByRole("button", { name: "开源规则库" }));
  const library = await screen.findByRole("dialog", { name: "开源规则库" });
  const panel = within(library);
  const toggle = panel.getByRole("button", { name: "收起规则库设置" });
  fireEvent.click(toggle);
  expect(panel.queryByRole("button", { name: "清除所有规则库" })).toBeNull();
  expect(toggle).toHaveAccessibleName("展开规则库设置");
  fireEvent.click(toggle);
  expect(
    panel.getByRole("complementary", { name: "规则库设置" }),
  ).toContainElement(panel.getByRole("button", { name: "清除所有规则库" }));
  expect(screen.queryByRole("dialog", { name: "规则库设置" })).toBeNull();
});
