import {
  cleanup,
  fireEvent,
  render as renderWithProviders,
  screen,
  waitFor,
  act,
} from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { RuleUpdatesProvider } from "../hooks/useRuleUpdates";
import { useState, type ComponentProps } from "react";
import ExportPreview from "./ExportDialog";
import { defaultExportPreferences } from "../utils/exportOptions";
import RuleLibrary from "./RuleLibrary";
import { defaultSettings } from "../test-settings";
import type {
  DomainRecord,
  ExportJob,
  ExportResult,
  RuleCategory,
  ScanTask,
} from "../types";
function ExportDialog(
  props: Omit<
    ComponentProps<typeof ExportPreview>,
    "preferences" | "onPreferencesChange"
  >,
) {
  const [preferences, onPreferencesChange] = useState(defaultExportPreferences);
  return (
    <ExportPreview
      {...props}
      preferences={preferences}
      onPreferencesChange={onPreferencesChange}
    />
  );
}
function render(ui: React.ReactElement) {
  return renderWithProviders(ui, { wrapper: RuleUpdatesProvider });
}
const { mockAPI, mockCopy, mockDownload } = vi.hoisted(() => ({
  mockAPI: vi.fn(),
  mockCopy: vi.fn(async () => {}),
  mockDownload: vi.fn(async () => {}),
}));
vi.mock("../services/api", () => ({
  api: mockAPI,
  copy: mockCopy,
  download: mockDownload,
}));
const task: ScanTask = {
  id: "test",
  target_url: "https://example.com",
  status: "completed",
  options: defaultSettings.scan,
  started_at: "2026-10-21T00:00:00Z",
  domain_count: 1,
  ip_count: 0,
  request_count: 1,
  pages: [],
};
const domains: DomainRecord[] = [
  {
    hostname: "example.com",
    kind: "domain",
    first_seen: task.started_at,
    request_count: 1,
    resource_types: ["Document"],
    request_ids: ["a"],
    source: "browser-observed",
  },
];
const output: ExportResult = {
  attribution: "",
  content: "rules:\n  - DOMAIN,example.com,dibao\n",
  filename: "rules.yaml",
  mime: "application/yaml",
  observed_domains: 1,
  added_rules: 0,
  duplicate_or_covered: 0,
  final_rules: 1,
  warnings: [],
  entries: [
    {
      rule_type: "DOMAIN",
      rule_value: "example.com",
      label: "本次抓取",
      selected: true,
      origins: [],
    },
  ],
};
const emptySources = ["blackmatrix7", "v2fly"].map((id) => ({
  id,
  category_count: 0,
  status: "not_initialized",
}));
beforeEach(() => {
  mockAPI.mockReset();
  mockCopy.mockClear();
  mockDownload.mockClear();
  mockAPI.mockImplementation(
    async (path: string, _method: string, body?: { excluded?: string[] }) => {
      if (path === "/rules/categories") return [];
      if (path.startsWith("/rules/sources")) return emptySources;
      if (body?.excluded?.length) throw new Error("没有可导出的已选择域名规则");
      return output;
    },
  );
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});
describe("导出预览", () => {
  const category: RuleCategory = {
    id: "v2fly:example",
    name: "Example",
    source: "v2fly",
    version: "one",
    path: "data/example",
    loaded: true,
    broad: false,
    rule_count: 1,
    warnings: [],
  };
  function show(mode: "observed" | "merged" = "merged", current = task) {
    const view = render(
      <ExportDialog
        task={current}
        domains={domains}
        settings={defaultSettings}
        onClose={vi.fn()}
        notify={vi.fn()}
      />,
    );
    if (mode === "merged") chooseMerged();
    return view;
  }
  function chooseMerged() {
    fireEvent.click(screen.getByRole("radio", { name: "抓取结果+开源规则库" }));
  }
  it("再次点已选 Clash 才展开列表选项，其他格式始终使用完整内容", async () => {
    show("observed");
    const clash = screen.getByRole("radio", { name: "Clash / Mihomo YAML" });
    const listOnly = () =>
      screen.queryByRole("checkbox", { name: /只输出规则列表/ });
    const latest = () =>
      mockAPI.mock.calls.filter(([path]) => path === "/export").at(-1)?.[2];
    await screen.findByRole("checkbox", { name: "导出 DOMAIN,example.com" });
    expect(listOnly()).toBeNull();
    expect(screen.queryByRole("textbox", { name: "策略组名称" })).toBeNull();
    fireEvent.click(clash);
    expect(screen.getByRole("textbox", { name: "策略组名称" })).toHaveValue(
      defaultSettings.policy,
    );
    const label = screen.getByText(/只输出规则列表/);
    fireEvent.click(label);
    expect(listOnly()).toBeChecked();
    fireEvent.click(label);
    expect(listOnly()).not.toBeChecked();
    fireEvent.click(listOnly()!);
    await waitFor(() =>
      expect(latest()).toMatchObject({ format: "clash", list_only: true }),
    );
    fireEvent.click(
      screen.getByRole("radio", { name: "Mihomo Rule Provider" }),
    );
    await waitFor(() => expect(listOnly()).toBeNull());
    await waitFor(() =>
      expect(latest()).toMatchObject({ format: "provider", list_only: false }),
    );
    fireEvent.click(screen.getByRole("radio", { name: /sing-box/ }));
    await waitFor(() =>
      expect(latest()).toMatchObject({ format: "singbox", list_only: false }),
    );
    fireEvent.click(clash);
    expect(listOnly()).toBeNull();
    fireEvent.keyDown(clash, { key: "Enter" });
    expect(listOnly()).toBeChecked();
    fireEvent.click(clash);
    await waitFor(() => expect(listOnly()).toBeNull());
  });
  it("纯域名选项仅影响 TXT，预览和保存使用勾选后的内容", async () => {
    mockAPI.mockImplementation(
      async (path: string, _method: string, job?: ExportJob) => {
        if (path !== "/export") return [];
        if (job?.format !== "domains") return output;
        return {
          ...output,
          content: job.root_domains_only ? "example.com\n" : "a.example.com\n",
          filename: "rules.txt",
          mime: "text/plain",
          entries: [
            {
              ...output.entries[0],
              rule_value: "a.example.com",
              output_domain: job.root_domains_only ? "example.com" : undefined,
            },
          ],
        };
      },
    );
    show("observed");
    const option = screen.getByRole("radio", { name: "纯域名 TXT" });
    const clash = screen.getByRole("radio", { name: "Clash / Mihomo YAML" });
    fireEvent.click(clash);
    fireEvent.change(screen.getByLabelText("策略组名称"), {
      target: { value: "HOME" },
    });
    fireEvent.click(option);
    await screen.findByRole("checkbox", { name: "导出 a.example.com" });
    expect(screen.queryByLabelText("策略组名称")).toBeNull();
    expect(
      screen.queryByRole("checkbox", { name: /DOMAIN-SUFFIX/ }),
    ).toBeNull();
    expect(screen.queryByRole("checkbox", { name: "仅保留主域名" })).toBeNull();
    fireEvent.click(option);
    const roots = screen.getByRole("checkbox", { name: "仅保留主域名" });
    expect(roots).not.toBeChecked();
    fireEvent.click(roots);
    await screen.findByText("→ example.com");
    fireEvent.keyDown(roots, { key: "Escape" });
    expect(option).toHaveFocus();
    fireEvent.click(screen.getByRole("tab", { name: "文件内容" }));
    expect(document.querySelector(".preview-file-text")?.textContent).toBe(
      "example.com",
    );
    fireEvent.click(screen.getByRole("button", { name: "下载文件" }));
    expect(mockDownload).toHaveBeenCalledWith(
      "example.com\n",
      "rules.txt",
      "text/plain",
    );
    fireEvent.click(clash);
    fireEvent.click(clash);
    expect(screen.getByLabelText("策略组名称")).toHaveValue("HOME");
    await waitFor(() =>
      expect(
        mockAPI.mock.calls.filter(([path]) => path === "/export").at(-1)?.[2],
      ).toMatchObject({
        format: "clash",
        policy: "HOME",
        root_domains_only: false,
      }),
    );
  });
  it("所有条目已选时禁用恢复全选，取消后可恢复", async () => {
    show("observed");
    const entry = await screen.findByRole("checkbox", {
      name: "导出 DOMAIN,example.com",
    });
    const reset = screen.getByRole("button", { name: "恢复全选" });
    expect(reset).toBeDisabled();
    fireEvent.click(entry);
    expect(reset).toBeEnabled();
    fireEvent.click(reset);
    expect(reset).toBeDisabled();
    expect(entry).toBeChecked();
  });
  it("浮卡独立于设置和预览，点击外部或 Escape 仅收起浮卡", async () => {
    show("observed");
    await screen.findByRole("checkbox", { name: "导出 DOMAIN,example.com" });
    const clash = screen.getByRole("radio", { name: "Clash / Mihomo YAML" });
    expect(screen.queryByRole("button", { name: "下载规则库" })).toBeNull();
    fireEvent.click(clash);
    const card = screen.getByRole("region", { name: "Clash 输出选项" });
    expect(card.closest("#export-settings")).toBeNull();
    fireEvent.keyDown(card, { key: "Escape" });
    expect(card).not.toBeInTheDocument();
    expect(clash).toHaveFocus();
    chooseMerged();
    const trigger = screen.getByRole("button", { name: "下载规则库" });
    expect(trigger.closest(".export-category-row")).toContainElement(
      screen.getByRole("combobox", { name: "规则分类" }),
    );
    fireEvent.click(trigger);
    expect(
      screen.getByRole("region", { name: "规则库下载" }),
    ).toBeInTheDocument();
    fireEvent.pointerDown(screen.getByRole("textbox", { name: "文件名称" }));
    expect(screen.queryByRole("region", { name: "规则库下载" })).toBeNull();
    expect(trigger).toHaveAttribute("aria-expanded", "false");
    expect(mockAPI.mock.calls.some(([path]) => path === "/rules/sync")).toBe(
      false,
    );
  });
  it("切换范围、连续输入和整框勾选静默更新，拦住过期预览", async () => {
    show("observed");
    await screen.findByRole("checkbox", { name: "导出 DOMAIN,example.com" });
    const save = screen.getByRole("button", { name: "下载文件" });
    expect(screen.queryByRole("button", { name: "查看策略组说明" })).toBeNull();
    chooseMerged();
    expect(save).toBeDisabled();
    expect(screen.queryByRole("progressbar")).toBeNull();
    fireEvent.click(screen.getByRole("radio", { name: "抓取结果" }));
    fireEvent.click(screen.getByRole("radio", { name: "Clash / Mihomo YAML" }));
    const policy = screen.getByRole("textbox", { name: "策略组名称" });
    fireEvent.change(policy, { target: { value: "Team" } });
    fireEvent.change(policy, { target: { value: "Team 2" } });
    expect(save).toBeDisabled();
    expect(screen.queryByRole("progressbar")).toBeNull();
    await waitFor(() => expect(save).toBeEnabled());
    const suffix = screen.getByRole("checkbox", {
      name: "域名范围使用 DOMAIN-SUFFIX",
    });
    fireEvent.click(screen.getByText("域名范围使用 DOMAIN-SUFFIX"));
    expect(suffix).toBeChecked();
    expect(screen.queryByRole("progressbar")).toBeNull();
    await waitFor(() => expect(save).toBeEnabled());
    expect(
      mockAPI.mock.calls.filter(([path]) => path === "/export").at(-1)?.[2],
    ).toMatchObject({ policy: "Team 2", use_suffix: true });
    fireEvent.click(screen.getByText("域名范围使用 DOMAIN-SUFFIX"));
    expect(suffix).not.toBeChecked();
  });
  it("暂无可用分类时提供下载，任一来源下载成功后即可使用", async () => {
    vi.useFakeTimers();
    let sources = emptySources;
    const cached = {
      ...category,
      id: "blackmatrix7:example",
      source: "blackmatrix7",
    };
    const transfers = new Map<
      string,
      { complete: () => void; fail: (error: Error) => void }
    >();
    mockAPI.mockImplementation(
      async (path: string, _method: string, body?: { source?: string }) => {
        if (path.startsWith("/rules/sources")) return sources;
        if (path === "/rules/categories")
          return sources.some(({ category_count }) => category_count)
            ? [cached]
            : [];
        if (path === "/rules/sync" && body?.source) {
          return new Promise<typeof sources>((resolve, reject) => {
            const id = body.source!;
            transfers.set(id, {
              complete: () => {
                sources = sources.map((source) =>
                  source.id === id
                    ? { ...source, category_count: 1, status: "ready" }
                    : source,
                );
                resolve(sources);
              },
              fail: reject,
            });
          });
        }
        return output;
      },
    );
    show("observed");
    await act(async () => {
      await vi.advanceTimersByTimeAsync(200);
    });
    const merge = screen.getByRole("radio", { name: "抓取结果+开源规则库" });
    fireEvent.click(merge);
    const input = screen.getByRole("combobox", { name: "规则分类" });
    expect(merge).toBeChecked();
    expect(input).toHaveAttribute("aria-invalid", "true");
    const button = screen.getByRole("button", { name: "下载规则库" });
    fireEvent.click(button);
    const card = screen.getByRole("region", { name: "规则库下载" });
    expect(transfers.size).toBe(0);
    expect(card).toHaveTextContent("blackmatrix7");
    expect(card).toHaveTextContent("v2fly");
    fireEvent.click(screen.getByRole("button", { name: "全部下载" }));
    const progress = screen.getByRole("progressbar", {
      name: "正在下载规则库",
    });
    expect(card).toContainElement(progress);
    expect(input.closest(".export-library")).not.toContainElement(progress);
    expect(button).toBeEnabled();
    expect(screen.getByRole("button", { name: "全部下载" })).toBeDisabled();
    expect(transfers.has("v2fly")).toBe(false);
    await act(async () => {
      transfers.get("blackmatrix7")!.complete();
    });
    expect(transfers.has("v2fly")).toBe(true);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(6200);
    });
    expect(progress).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "导出设置" }));
    expect(progress).not.toBeInTheDocument();
    expect(button.closest("#export-settings")).toHaveAttribute("inert");
    expect(merge.closest("#export-settings")).toHaveAttribute("inert");
    expect(
      screen.getByLabelText("输出格式").closest("#export-settings"),
    ).toHaveAttribute("inert");
    fireEvent.click(screen.getByRole("button", { name: "导出设置" }));
    fireEvent.click(button);
    expect(screen.getByRole("progressbar")).toBeInTheDocument();
    await act(async () => {
      transfers.get("v2fly")!.fail(new Error("服务响应超时"));
    });
    expect(
      screen.queryByRole("progressbar", { name: "正在下载规则库" }),
    ).toBeNull();
    expect(screen.queryByText(/服务响应超时/)).toBeNull();
    const warning = screen.getByRole("button", { name: "v2fly 的规则库提示" });
    fireEvent.click(warning);
    expect(screen.getByRole("tooltip")).toHaveTextContent("服务响应超时");
    fireEvent.keyDown(warning, { key: "Escape" });
    expect(warning).toHaveAttribute("aria-expanded", "false");
    expect(screen.getByRole("button", { name: "下载 v2fly" })).toBeEnabled();
    expect(button).toBeEnabled();
    fireEvent.click(screen.getByRole("button", { name: "关闭规则库下载" }));
    expect(input).toHaveAttribute("aria-invalid", "false");
    fireEvent.change(input, { target: { value: category.name } });
    fireEvent.keyDown(input, { key: "ArrowDown" });
    expect(
      screen.getByRole("option", { name: new RegExp(category.name) }),
    ).toBeInTheDocument();
  });
  it("手动检查不下载，全部下载只补缺，已缓存的停更来源跳过检查", async () => {
    const cached = {
      category_count: 5,
      loaded_count: 5,
      version: "one",
      remote_version: "one",
      status: "ready",
    };
    let items = [
      { ...cached, id: "v2fly" },
      {
        ...cached,
        id: "metacubex",
        category_count: 0,
        loaded_count: 0,
        version: "",
        remote_version: "",
      },
      {
        ...cached,
        id: "blackmatrix7",
        archived_on: "2026-11-28",
        remote_version: "different",
      },
    ];
    const actions: string[] = [];
    mockAPI.mockImplementation(
      async (path: string, _method: string, body?: { source: string }) => {
        if (path.startsWith("/rules/sources")) return items;
        if (path === "/rules/categories") return [category];
        if (path === "/rules/check") {
          actions.push("check " + body!.source);
          const current = items.find((s) => s.id === body!.source)!;
          current.remote_version = current.id === "v2fly" ? "two" : "one";
          return { ...current };
        }
        if (path === "/rules/sync") {
          actions.push("sync " + body!.source);
          items = items.map((s) =>
            s.id === body!.source
              ? {
                  ...s,
                  ...cached,
                  version: s.remote_version || "one",
                  remote_version: s.remote_version || "one",
                }
              : s,
          );
          return items;
        }
        return output;
      },
    );
    show();
    fireEvent.click(screen.getByRole("button", { name: "下载规则库" }));
    const refresh = await screen.findByRole("button", { name: "检查更新" });
    const all = await screen.findByRole("button", { name: "全部下载" });
    expect(actions).toEqual([]);
    expect(screen.queryByRole("button", { name: /^更新 / })).toBeNull();
    fireEvent.click(all);
    await waitFor(() => expect(all).not.toBeInTheDocument());
    expect(actions).toEqual(["sync metacubex"]);
    expect(refresh).toBeEnabled();
    fireEvent.click(refresh);
    const update = await screen.findByRole("button", { name: "更新 v2fly" });
    await waitFor(() => expect(update).toBeEnabled());
    expect(actions).toEqual([
      "sync metacubex",
      "check v2fly",
      "check metacubex",
    ]);
    expect(
      screen.queryByRole("button", { name: "更新 blackmatrix7" }),
    ).toBeNull();
    fireEvent.click(update);
    await waitFor(() => expect(update).not.toBeInTheDocument());
    expect(actions.at(-1)).toBe("sync v2fly");
    expect(refresh).toBeEnabled();
  });
  it("文件名称移到操作区，清空后禁用软件目录保存并保留默认文件名", async () => {
    vi.stubGlobal("castoriceDesktop", { version: "test" });
    show("observed");
    const name = screen.getByRole("textbox", { name: "文件名称" });
    expect(name.closest(".export-actions")).not.toBeNull();
    expect(name).toHaveValue("castorice-rules");
    const save = screen.getByRole("button", { name: "保存到软件目录" });
    expect(save.previousElementSibling).toContainElement(name);
    expect(screen.queryByRole("button", { name: /^关闭$/ })).toBeNull();
    await waitFor(() => expect(save).toBeEnabled());
    fireEvent.change(name, { target: { value: "  " } });
    expect(save).toBeDisabled();
    fireEvent.click(save);
    expect(mockDownload).not.toHaveBeenCalled();
    expect(name).toHaveAttribute("placeholder", "castorice-rules");
    fireEvent.change(name, { target: { value: "自定义文件" } });
    await waitFor(() => expect(save).toBeEnabled());
    expect(mockAPI).toHaveBeenCalledWith(
      "/export",
      "POST",
      expect.objectContaining({ filename: "自定义文件" }),
      expect.anything(),
    );
  });
  it("分类输入后才显示候选，轮询与新分类对象不清除搜索内容", async () => {
    vi.useFakeTimers();
    let version = "one";
    mockAPI.mockImplementation(async (path: string) => {
      if (path === "/rules/categories") return [{ ...category, version }];
      if (path.startsWith("/rules/sources")) return [];
      return output;
    });
    show();
    await act(async () => {
      await vi.advanceTimersByTimeAsync(200);
    });
    const input = screen.getByRole("combobox", { name: "规则分类" });
    fireEvent.mouseDown(input);
    fireEvent.keyDown(input, { key: "ArrowDown" });
    expect(screen.queryByRole("listbox")).not.toBeInTheDocument();
    fireEvent.change(input, { target: { value: "Exam" } });
    expect(screen.getByRole("option", { name: /Example/ })).toBeInTheDocument();
    version = "two";
    await act(async () => {
      await vi.advanceTimersByTimeAsync(9200);
    });
    expect(input).toHaveValue("Exam");
    expect(screen.getByRole("option", { name: /Example/ })).toBeInTheDocument();
    fireEvent.click(screen.getByRole("option", { name: /Example/ }));
    await act(async () => {
      await vi.advanceTimersByTimeAsync(200);
    });
    expect(screen.getByRole("button", { name: "导出设置" })).toHaveAttribute(
      "aria-expanded",
      "true",
    );
    fireEvent.change(input, { target: { value: "Another" } });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(6200);
    });
    expect(input).toHaveValue("Another");
    expect(screen.getByText("Example · v2fly")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "下载文件" })).toBeEnabled();
  });
  it("按需下载期间保留输入与原预览，未完成的新范围不能导出", async () => {
    vi.useFakeTimers();
    let loaded = false;
    let finish: ((c: RuleCategory) => void) | undefined;
    mockAPI.mockImplementation(async (path: string) => {
      if (path === "/rules/categories") return [{ ...category, loaded }];
      if (path.startsWith("/rules/sources")) return [];
      if (path === "/rules/load")
        return new Promise<RuleCategory>((resolve) => {
          finish = resolve;
        });
      return output;
    });
    show();
    await act(async () => {
      await vi.advanceTimersByTimeAsync(200);
    });
    const row = screen.getByRole("checkbox", {
      name: "导出 DOMAIN,example.com",
    });
    const input = screen.getByRole("combobox", { name: "规则分类" });
    fireEvent.change(input, { target: { value: "Exam" } });
    fireEvent.click(screen.getByRole("option", { name: /Example/ }));
    fireEvent.change(input, { target: { value: "Still typing" } });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(6200);
    });
    expect(input).toHaveValue("Still typing");
    expect(row).toBeInTheDocument();
    expect(row).toBeDisabled();
    expect(screen.getByRole("button", { name: "下载文件" })).toBeDisabled();
    expect(
      mockAPI.mock.calls.filter(([path]) => path === "/export"),
    ).toHaveLength(1);
    loaded = true;
    await act(async () => {
      finish!({ ...category, loaded });
    });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(200);
    });
    expect(input).toHaveValue("Still typing");
    expect(screen.getByRole("button", { name: "下载文件" })).toBeEnabled();
    expect(screen.getByRole("button", { name: "导出设置" })).toHaveAttribute(
      "aria-expanded",
      "true",
    );
  });
  it("按来源筛选包含双方匹配，取消选择不影响归属，观察模式隐藏规则库筛选", async () => {
    const entries = [
      output.entries[0],
      {
        ...output.entries[0],
        rule_value: "both.example.com",
        label: "双方匹配",
      },
      {
        ...output.entries[0],
        rule_value: "library.example.com",
        label: "规则库补充",
      },
      {
        ...output.entries[0],
        rule_value: "covered.example.com",
        label: "规则库补充",
        covered_by: "DOMAIN-SUFFIX,example.com",
      },
    ];
    mockAPI.mockImplementation(async (path: string) =>
      path === "/rules/categories"
        ? []
        : path.startsWith("/rules/sources")
          ? []
          : { ...output, entries },
    );
    show();
    await screen.findByRole("checkbox", { name: "导出 DOMAIN,example.com" });
    const filter = screen.getByRole("combobox", { name: "显示条目" });
    fireEvent.mouseDown(filter);
    expect(
      screen.queryByRole("option", { name: "已勾选" }),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole("option", { name: "未勾选" }),
    ).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("option", { name: "本次抓取" }));
    expect(
      screen.getAllByRole("checkbox", { name: /^导出 DOMAIN,/ }),
    ).toHaveLength(2);
    fireEvent.click(
      screen.getByRole("checkbox", { name: "导出 DOMAIN,example.com" }),
    );
    expect(
      screen.getAllByRole("checkbox", { name: /^导出 DOMAIN,/ }),
    ).toHaveLength(2);
    fireEvent.mouseDown(filter);
    fireEvent.click(screen.getByRole("option", { name: "规则库补充" }));
    expect(
      screen.getAllByRole("checkbox", { name: /^导出 DOMAIN,/ }),
    ).toHaveLength(2);
    fireEvent.mouseDown(filter);
    fireEvent.click(screen.getByRole("option", { name: "被覆盖" }));
    expect(
      screen.getByRole("checkbox", { name: "导出 DOMAIN,covered.example.com" }),
    ).toBeInTheDocument();
    fireEvent.click(screen.getByRole("radio", { name: "抓取结果" }));
    fireEvent.mouseDown(filter);
    expect(
      screen.queryByRole("option", { name: "规则库补充" }),
    ).not.toBeInTheDocument();
    expect(screen.getByRole("option", { name: "全部条目" })).toHaveAttribute(
      "aria-selected",
      "true",
    );
  });
  it("清空后改选另一分类，迟到的按需下载不能恢复旧选择", async () => {
    vi.useFakeTimers();
    const second = {
      ...category,
      id: "v2fly:other",
      name: "Other",
      loaded: false,
    };
    const pending = new Map<string, (value: RuleCategory) => void>();
    mockAPI.mockImplementation(
      async (path: string, _method: string, body?: { id?: string }) => {
        if (path === "/rules/categories")
          return [{ ...category, loaded: false }, second];
        if (path.startsWith("/rules/sources")) return [];
        if (path === "/rules/load")
          return new Promise<RuleCategory>((resolve) =>
            pending.set(body!.id!, resolve),
          );
        return output;
      },
    );
    show();
    await act(async () => {
      await vi.advanceTimersByTimeAsync(200);
    });
    const input = screen.getByRole("combobox", { name: "规则分类" });
    fireEvent.change(input, { target: { value: "Exam" } });
    fireEvent.click(screen.getByRole("option", { name: /Example/ }));
    fireEvent.click(screen.getByLabelText("Clear"));
    fireEvent.change(input, { target: { value: "Other" } });
    fireEvent.click(screen.getByRole("option", { name: /Other/ }));
    await act(async () => {
      pending.get(second.id)!({ ...second, loaded: true });
    });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(200);
    });
    expect(screen.getByText("Other · v2fly")).toBeInTheDocument();
    await act(async () => {
      pending.get(category.id)!({ ...category, loaded: true });
    });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(200);
    });
    expect(screen.queryByText("Example · v2fly")).not.toBeInTheDocument();
    expect(
      mockAPI.mock.calls.filter(([path]) => path === "/export").at(-1)?.[2]
        .category_ids,
    ).toEqual([second.id]);
    expect(screen.getByRole("button", { name: "下载文件" })).toBeEnabled();
  });
  it("抓取与后缀提示默认收起，点击显示并可用 Escape 关闭", async () => {
    show("observed", { ...task, status: "timeout" });
    await screen.findByRole("checkbox", { name: "导出 DOMAIN,example.com" });
    expect(screen.queryByText(/结果来源：/)).not.toBeInTheDocument();
    expect(
      screen.queryByText("需与客户端已有策略组名称一致"),
    ).not.toBeInTheDocument();
    expect(screen.queryByRole("tooltip")).not.toBeInTheDocument();
    const hint = screen.getByRole("button", { name: "查看抓取与范围提示" });
    fireEvent.click(hint);
    expect(await screen.findByRole("tooltip")).toHaveTextContent(
      "本次包含失败或未完成的请求",
    );
    fireEvent.keyDown(hint, { key: "Escape" });
    await waitFor(() =>
      expect(screen.queryByRole("tooltip")).not.toBeInTheDocument(),
    );
    fireEvent.click(
      screen.getByRole("checkbox", { name: "域名范围使用 DOMAIN-SUFFIX" }),
    );
    fireEvent.click(
      screen.getByRole("button", { name: "查看 DOMAIN-SUFFIX 提示" }),
    );
    expect(await screen.findByRole("tooltip")).toHaveTextContent(
      "已主动选择 DOMAIN-SUFFIX",
    );
    expect(screen.getByRole("tooltip")).toHaveTextContent(
      "默认精确 DOMAIN 更保守",
    );
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });
  it("最终下载前拒绝已更新的分类，并刷新到新版本后才导出", async () => {
    let version = "one";
    const category = () => ({
      id: "v2fly:app",
      name: "app",
      source: "v2fly",
      version,
      content_hash: "hash",
      loaded: true,
      warnings: [],
      rule_count: 1,
    });
    mockAPI.mockImplementation(
      async (path: string, _method: string, body?: ExportJob) => {
        if (path === "/rules/categories") return [category()];
        if (path.startsWith("/rules/sources")) return [];
        if (body?.mode === "observed") return output;
        if (body?.category_versions?.["v2fly:app"] !== version + ":hash")
          throw Object.assign(new Error("规则已更新"), { status: 409 });
        return { ...output, content: version };
      },
    );
    render(
      <ExportDialog
        task={task}
        domains={domains}
        settings={defaultSettings}
        onClose={vi.fn()}
        notify={vi.fn()}
      />,
    );
    chooseMerged();
    fireEvent.change(screen.getByRole("combobox", { name: "规则分类" }), {
      target: { value: "app" },
    });
    fireEvent.click(await screen.findByRole("option", { name: /app/ }));
    const button = screen.getByRole("button", { name: "下载文件" });
    await waitFor(() => expect(button).toBeEnabled());
    version = "two";
    fireEvent.click(button);
    await waitFor(() =>
      expect(mockAPI).toHaveBeenCalledWith(
        "/export",
        "POST",
        expect.objectContaining({
          category_versions: { "v2fly:app": "two:hash" },
        }),
        expect.objectContaining({ signal: expect.any(AbortSignal) }),
      ),
    );
    expect(mockDownload).not.toHaveBeenCalled();
    await waitFor(() => expect(button).toBeEnabled());
    fireEvent.click(button);
    await waitFor(() =>
      expect(mockDownload).toHaveBeenCalledWith(
        "two",
        output.filename,
        output.mime,
      ),
    );
    await waitFor(() =>
      expect(
        screen.getByRole("button", { name: "校验并准备复制" }),
      ).toBeEnabled(),
    );
    fireEvent.click(screen.getByRole("button", { name: "校验并准备复制" }));
    const copyButton = await screen.findByRole("button", {
      name: "复制已核对快照",
    });
    await waitFor(() => expect(copyButton).toBeEnabled());
    expect(mockCopy).not.toHaveBeenCalled();
    fireEvent.click(copyButton);
    await waitFor(() => expect(mockCopy).toHaveBeenCalledWith("two"));
    await waitFor(() => expect(copyButton).toBeEnabled());
    mockCopy.mockClear();
    version = "three";
    fireEvent.click(copyButton);
    await waitFor(() =>
      expect(
        screen.getByRole("button", { name: "校验并准备复制" }),
      ).toBeEnabled(),
    );
    expect(mockCopy).not.toHaveBeenCalled();
  });
  it("全部取消时不插入错误提示或显示旧文件，仍可恢复选择", async () => {
    render(
      <ExportDialog
        task={task}
        domains={domains}
        settings={defaultSettings}
        onClose={vi.fn()}
        notify={vi.fn()}
      />,
    );
    const checkbox = await screen.findByRole("checkbox", {
      name: "导出 DOMAIN,example.com",
    });
    await waitFor(() =>
      expect(screen.getByRole("button", { name: "下载文件" })).toBeEnabled(),
    );
    fireEvent.click(checkbox);
    expect(screen.getByText("最终导出 0 条")).toBeInTheDocument();
    expect(screen.queryByRole("alert")).toBeNull();
    expect(screen.getByRole("button", { name: "复制内容" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "下载文件" })).toBeDisabled();
    expect(checkbox).not.toBeChecked();
    fireEvent.click(screen.getByRole("tab", { name: "文件内容" }));
    expect(
      screen.getByRole("region", { name: "规则文件预览" }),
    ).not.toHaveTextContent("DOMAIN,example.com");
    expect(screen.getByLabelText("总行数")).toHaveTextContent("0");
    fireEvent.click(screen.getByRole("tab", { name: "条目与来源" }));
    const restored = screen.getByRole("checkbox", {
      name: "导出 DOMAIN,example.com",
    });
    fireEvent.click(restored);
    await waitFor(() =>
      expect(screen.getByRole("button", { name: "下载文件" })).toBeEnabled(),
    );
    expect(restored).toBeChecked();
  });
  it("未下载规则库时保留观察预览，提供下载入口，不冒充合并结果", async () => {
    render(
      <ExportDialog
        task={task}
        domains={domains}
        settings={defaultSettings}
        onClose={vi.fn()}
        notify={vi.fn()}
      />,
    );
    chooseMerged();
    expect(screen.getByRole("combobox", { name: /规则分类/ })).toBeRequired();
    expect(
      await screen.findByRole("checkbox", { name: "导出 DOMAIN,example.com" }),
    ).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "下载规则库" })).toBeEnabled();
    expect(
      mockAPI.mock.calls
        .filter(([path]) => path === "/export")
        .every(
          ([, , job]) => job.mode === "observed" && !job.category_ids.length,
        ),
    ).toBe(true);
    expect(screen.getByRole("button", { name: "下载文件" })).toBeDisabled();
  });
  it("导出页下载完成后立即显示可搜索分类，选择后使用真实合并请求", async () => {
    const category: RuleCategory = {
      id: "v2fly:example",
      name: "Example",
      source: "v2fly",
      version: "abc",
      path: "data/example",
      loaded: true,
      broad: false,
      rule_count: 1,
      warnings: [],
    };
    let downloaded = false;
    let updating = false;
    const syncCalls: string[] = [];
    mockAPI.mockImplementation(
      async (path: string, _method: string, body?: { source?: string }) => {
        if (path === "/rules/categories") return downloaded ? [category] : [];
        if (path.startsWith("/rules/sources"))
          return downloaded
            ? emptySources.map((s) => ({
                ...s,
                category_count: 1,
                status: "ready",
              }))
            : emptySources;
        if (path === "/rules/sync") {
          if (updating) throw new Error("并发更新冲突");
          updating = true;
          syncCalls.push(body!.source!);
          await new Promise((resolve) => setTimeout(resolve, 10));
          downloaded = true;
          updating = false;
          return emptySources.map((s) =>
            s.id === body?.source
              ? { ...s, category_count: 1, status: "ready" }
              : s,
          );
        }
        return output;
      },
    );
    render(
      <ExportDialog
        task={task}
        domains={domains}
        settings={defaultSettings}
        onClose={vi.fn()}
        notify={vi.fn()}
      />,
    );
    chooseMerged();
    fireEvent.click(await screen.findByRole("button", { name: "下载规则库" }));
    expect(syncCalls).toEqual([]);
    fireEvent.click(await screen.findByRole("button", { name: "下载 v2fly" }));
    await waitFor(() => expect(syncCalls).toHaveLength(1));
    await waitFor(() =>
      expect(
        mockAPI.mock.calls.filter(([path]) => path === "/rules/categories")
          .length,
      ).toBeGreaterThan(1),
    );
    await waitFor(() =>
      expect(screen.queryByRole("button", { name: "全部下载" })).toBeNull(),
    );
    expect(syncCalls).toEqual(["v2fly"]);
    expect(screen.queryByRole("button", { name: "更新 v2fly" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "下载规则库" }));
    const input = screen.getByRole("combobox", { name: "规则分类" });
    fireEvent.change(input, { target: { value: "Exam" } });
    fireEvent.keyDown(input, { key: "ArrowDown" });
    fireEvent.click(await screen.findByRole("option", { name: /Example/ }));
    await waitFor(() =>
      expect(
        mockAPI.mock.calls.some(
          ([path, , job]) =>
            path === "/export" &&
            job.mode === "merged" &&
            job.category_ids.includes(category.id),
        ),
      ).toBe(true),
    );
    await waitFor(() =>
      expect(screen.getByRole("button", { name: "下载文件" })).toBeEnabled(),
    );
  });
  it("分页只渲染30条，点击和 Shift 跨页选择，筛选保留完整计数", async () => {
    const entries = Array.from({ length: 95 }, (_, i) => ({
      ...output.entries[0],
      rule_value: `d${String(i).padStart(3, "0")}.example.com`,
      origins: [
        {
          source: "v2fly",
          source_category: "example-app",
          source_version: "abc",
        },
      ],
    }));
    mockAPI.mockImplementation(async (path: string) =>
      path === "/rules/categories"
        ? []
        : path.startsWith("/rules/sources")
          ? emptySources
          : { ...output, entries },
    );
    render(
      <ExportDialog
        task={task}
        domains={domains}
        settings={defaultSettings}
        onClose={vi.fn()}
        notify={vi.fn()}
      />,
    );
    await screen.findByRole("checkbox", {
      name: "导出 DOMAIN,d000.example.com",
    });
    expect(
      screen.getAllByRole("checkbox", { name: /^导出 DOMAIN,/ }),
    ).toHaveLength(30);
    const count = screen.getByLabelText("选中条目数 / 总条目数");
    expect(count).toHaveTextContent("95 / 95");
    fireEvent.click(screen.getByRole("checkbox", { name: "选择本页" }));
    expect(count).toHaveTextContent("65 / 95");
    fireEvent.click(screen.getByRole("button", { name: "下一页" }));
    const checkedRow = screen.getByRole("checkbox", {
      name: "导出 DOMAIN,d030.example.com",
    });
    expect(checkedRow).toBeChecked();
    fireEvent.click(screen.getByText("DOMAIN,d030.example.com"), {
      ctrlKey: true,
    });
    expect(checkedRow).not.toBeChecked();
    fireEvent.click(screen.getByRole("button", { name: "上一页" }));
    fireEvent.click(screen.getByText("DOMAIN,d028.example.com"), {
      shiftKey: true,
    });
    expect(
      screen.getByRole("checkbox", { name: "导出 DOMAIN,d028.example.com" }),
    ).toBeChecked();
    expect(
      screen.getByRole("checkbox", { name: "导出 DOMAIN,d029.example.com" }),
    ).toBeChecked();
    expect(
      screen.getByRole("checkbox", { name: "导出 DOMAIN,d000.example.com" }),
    ).not.toBeChecked();
    fireEvent.change(screen.getByRole("textbox", { name: "搜索预览条目" }), {
      target: { value: "d094" },
    });
    expect(
      screen.getAllByRole("checkbox", { name: /^导出 DOMAIN,/ }),
    ).toHaveLength(1);
    expect(count).toHaveTextContent("67 / 95");
    fireEvent.change(screen.getByRole("textbox", { name: "搜索预览条目" }), {
      target: { value: "example-app" },
    });
    expect(
      screen.getAllByRole("checkbox", { name: /^导出 DOMAIN,/ }),
    ).toHaveLength(30);
    await waitFor(() =>
      expect(
        mockAPI.mock.calls.filter(([path]) => path === "/export").at(-1)?.[2]
          .excluded,
      ).toHaveLength(28),
    );
  });
  it("文件按行分页，复制下载完整文件，最后一行不丢失", async () => {
    const content =
      Array.from({ length: 451 }, (_, i) => `line-${i + 1}`).join("\n") + "\n";
    mockAPI.mockImplementation(async (path: string) =>
      path === "/rules/categories"
        ? []
        : path.startsWith("/rules/sources")
          ? emptySources
          : { ...output, content },
    );
    render(
      <ExportDialog
        task={task}
        domains={domains}
        settings={defaultSettings}
        onClose={vi.fn()}
        notify={vi.fn()}
      />,
    );
    await screen.findByRole("checkbox", { name: "导出 DOMAIN,example.com" });
    fireEvent.click(screen.getByRole("tab", { name: "文件内容" }));
    const preview = screen.getByRole("region", { name: "规则文件预览" });
    const numbers = preview.querySelector(".line-number")!;
    expect(preview).toHaveTextContent("line-200");
    expect(preview).not.toHaveTextContent("line-201");
    expect(screen.getByLabelText("总行数")).toHaveTextContent("451");
    fireEvent.click(screen.getByRole("button", { name: "第 3 页" }));
    expect(preview).toHaveTextContent("line-451");
    expect(numbers.textContent?.split("\n")[0]).toBe("401");
    expect(screen.getByLabelText("总行数")).toHaveTextContent("451");
    fireEvent.mouseDown(screen.getByRole("combobox", { name: "每页行数" }));
    expect(screen.queryByRole("option", { name: "100" })).toBeNull();
    expect(screen.getByRole("option", { name: "500" })).toBeInTheDocument();
    fireEvent.click(screen.getByRole("option", { name: "完整显示" }));
    expect(preview).toHaveTextContent("line-1");
    expect(preview).toHaveTextContent("line-451");
    expect(numbers.textContent?.split("\n")).toHaveLength(451);
    expect(numbers.textContent?.split("\n").at(-1)).toBe("451");
    expect(screen.queryByRole("button", { name: "下一页" })).toBeNull();
    expect(screen.queryByRole("button", { name: "选择完整文本" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "复制内容" }));
    fireEvent.click(screen.getByRole("button", { name: "下载文件" }));
    expect(mockCopy).toHaveBeenCalledWith(content);
    expect(mockDownload).toHaveBeenCalledWith(
      content,
      output.filename,
      output.mime,
    );
  });
  it("文件内容的编辑按钮可以切换，复制和下载都使用草稿", async () => {
    show("observed");
    await screen.findByRole("checkbox", { name: "导出 DOMAIN,example.com" });
    expect(screen.queryByRole("button", { name: "编辑文件内容" })).toBeNull();
    const fileTab = screen.getByRole("tab", { name: "文件内容" });
    fireEvent.click(fileTab);
    const pencil = screen.getByRole("button", { name: "编辑文件内容" });
    expect(pencil.previousElementSibling).toContainElement(fileTab);
    expect(pencil).toHaveAttribute("aria-pressed", "false");
    fireEvent.click(pencil);
    expect(pencil).toHaveAttribute("aria-pressed", "true");
    const getEditor = () =>
      screen.getByRole<HTMLTextAreaElement>("textbox", {
        name: "规则文件内容编辑区",
      });
    expect(getEditor()).toHaveValue(output.content);
    const draft = "rules:\n  - DOMAIN,example.org,TEST\n";
    fireEvent.change(getEditor(), { target: { value: draft } });
    expect(screen.queryByRole("button", { name: /全选/ })).toBeNull();
    fireEvent.click(pencil);
    expect(pencil).toHaveAttribute("aria-pressed", "false");
    expect(
      screen.queryByRole("textbox", { name: "规则文件内容编辑区" }),
    ).toBeNull();
    expect(screen.getByText(/DOMAIN,example.org,TEST/)).toBeInTheDocument();
    fireEvent.click(pencil);
    expect(getEditor()).toHaveValue(draft);
    fireEvent.change(screen.getByRole("textbox", { name: "文件名称" }), {
      target: { value: "renamed" },
    });
    await waitFor(() =>
      expect(screen.getByRole("button", { name: "下载文件" })).toBeEnabled(),
    );
    expect(getEditor()).toHaveValue(draft);
    fireEvent.click(screen.getByRole("button", { name: "复制内容" }));
    fireEvent.click(screen.getByRole("button", { name: "下载文件" }));
    expect(mockCopy).toHaveBeenCalledWith(draft);
    expect(mockDownload).toHaveBeenCalledWith(
      draft,
      output.filename,
      output.mime,
    );
  });
  it("计算失败和迟到的旧预览均不能下载，保留条目可恢复", async () => {
    let resolveOld: ((r: ExportResult) => void) | undefined;
    mockAPI.mockImplementation(
      async (path: string, _method: string, job?: ExportJob) => {
        if (path === "/rules/categories") return [];
        if (path.startsWith("/rules/sources")) return emptySources;
        if (job?.policy === "old")
          return new Promise<ExportResult>((resolve) => {
            resolveOld = resolve;
          });
        if (job?.policy === "bad") throw new Error("策略无效");
        return output;
      },
    );
    render(
      <ExportDialog
        task={task}
        domains={domains}
        settings={defaultSettings}
        onClose={vi.fn()}
        notify={vi.fn()}
      />,
    );
    await screen.findByRole("checkbox", { name: "导出 DOMAIN,example.com" });
    fireEvent.click(screen.getByRole("radio", { name: "Clash / Mihomo YAML" }));
    fireEvent.change(screen.getByLabelText("策略组名称"), {
      target: { value: "old" },
    });
    await waitFor(() => expect(resolveOld).toBeDefined());
    fireEvent.change(screen.getByLabelText("策略组名称"), {
      target: { value: "bad" },
    });
    await screen.findByText("策略无效");
    resolveOld!(output);
    await waitFor(() =>
      expect(screen.getByRole("button", { name: "下载文件" })).toBeDisabled(),
    );
  });
});

it("在规则库设置批量下载，切到导出预览后队列继续且进度和按钮同步", async () => {
  const sources = emptySources.map((s) => ({
    ...s,
    name: s.id,
    version: "",
    loaded_count: 0,
  }));
  const requests: string[] = [];
  let finish!: () => void;
  mockAPI.mockImplementation(
    async (path: string, _method: string, body?: { source: string }) => {
      if (path.startsWith("/rules/sources"))
        return sources.map((s) => ({ ...s }));
      if (path.startsWith("/rules/categories")) return [];
      if (path === "/rules/sync") {
        const id = body!.source;
        requests.push(id);
        await new Promise<void>((resolve) => {
          finish = resolve;
        });
        Object.assign(
          sources.find((s) => s.id === id)!,
          {
            category_count: 1,
            loaded_count: 1,
            version: "same",
            status: "ready",
          },
        );
        return sources.map((s) => ({ ...s }));
      }
      return output;
    },
  );
  const library = <RuleLibrary onClose={vi.fn()} notify={vi.fn()} />;
  const view = render(library);
  fireEvent.click(await screen.findByRole("button", { name: "全部下载" }));
  expect(requests).toEqual(["blackmatrix7"]);
  view.rerender(
    <ExportDialog
      task={task}
      domains={domains}
      settings={defaultSettings}
      onClose={vi.fn()}
      notify={vi.fn()}
    />,
  );
  fireEvent.click(screen.getByRole("radio", { name: "抓取结果+开源规则库" }));
  fireEvent.click(screen.getByRole("button", { name: "下载规则库" }));
  expect(screen.getByRole("button", { name: "全部下载" })).toBeDisabled();
  expect(
    screen.getByRole("progressbar", { name: "正在下载规则库" }),
  ).toBeVisible();
  await act(async () => finish());
  expect(requests).toEqual(["blackmatrix7", "v2fly"]);
  expect(screen.getByRole("button", { name: "下载中 v2fly" })).toBeDisabled();
  await act(async () => finish());
  expect(screen.queryByRole("button", { name: "全部下载" })).toBeNull();
  view.rerender(library);
  expect(screen.queryByRole("button", { name: "全部下载" })).toBeNull();
  expect(screen.getByRole("button", { name: "清除所有规则库" })).toBeEnabled();
});
