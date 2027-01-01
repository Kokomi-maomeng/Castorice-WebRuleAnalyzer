import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { copy } from "../services/api";
import StorageDirectory from "./StorageDirectory";

vi.mock("../services/api", () => ({ copy: vi.fn() }));
const path = "/便携 软件 & 测试/exports";
const notify = vi.fn();

function setup(openDirectory?: () => Promise<string>) {
  vi.stubGlobal("castoriceWindow", { openDirectory });
  const { unmount } = render(
    <StorageDirectory target="exports" path={path} notify={notify} />,
  );
  const open = screen.getByRole("button", { name: "打开导出目录" });
  const copyPath = screen.getByRole("button", { name: "复制导出目录路径" });
  return { open, copyPath, unmount };
}

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.resetAllMocks();
});

it("打开文件夹只传目录标识，独立复制按钮只复制完整路径", async () => {
  const launch = vi.fn().mockResolvedValue("opened");
  const { open, copyPath } = setup(launch);
  expect(open).toHaveAccessibleDescription(path);
  fireEvent.click(open);
  await waitFor(() =>
    expect(open.parentElement).toHaveAttribute("data-state", "opened"),
  );
  expect(launch).toHaveBeenCalledWith("exports");
  expect(copy).not.toHaveBeenCalled();
  fireEvent.click(copyPath);
  await waitFor(() =>
    expect(notify).toHaveBeenCalledWith("已复制导出目录路径"),
  );
  expect(launch).toHaveBeenCalledTimes(1);
  expect(copy).toHaveBeenCalledWith(path);
});

it.each(["missing", "unavailable", "rejected", "copied"])(
  "无法打开时复制并提示，桌面已复制时不重复写入 (%s)",
  async (result) => {
    const { open } = setup(
      result === "missing"
        ? undefined
        : async () => {
            if (result === "rejected") throw Error("launch failed");
            return result;
          },
    );
    fireEvent.click(open);
    await waitFor(() =>
      expect(notify).toHaveBeenCalledWith("无法打开文件夹，已复制导出目录路径"),
    );
    expect(copy).toHaveBeenCalledTimes(result === "copied" ? 0 : 1);
    if (result !== "copied") expect(copy).toHaveBeenCalledWith(path);
  },
);

it("剪贴板拒绝时选中完整路径，提示手动复制", async () => {
  vi.mocked(copy).mockRejectedValueOnce(Error("denied"));
  fireEvent.click(setup().open);
  await waitFor(() =>
    expect(notify).toHaveBeenCalledWith("无法自动复制，请手动复制导出目录路径"),
  );
  expect(window.getSelection()?.toString()).toBe(path);
});

it.each([false, true])(
  "无响应期间忽略重复点击，退出设置后不写剪贴板 (退出=%s)",
  async (leave) => {
    vi.useFakeTimers();
    const launch = vi.fn(() => new Promise<string>(() => {}));
    const { open, copyPath, unmount } = setup(launch);
    fireEvent.click(open);
    fireEvent.click(copyPath);
    fireEvent.click(open);
    expect(launch).toHaveBeenCalledTimes(1);
    expect(copy).not.toHaveBeenCalled();
    if (leave) unmount();
    await act(() => vi.advanceTimersByTimeAsync(3100));
    expect(copy).toHaveBeenCalledTimes(leave ? 0 : 1);
    expect(notify).toHaveBeenCalledTimes(leave ? 0 : 1);
  },
);
