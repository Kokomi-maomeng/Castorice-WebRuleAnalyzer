import { renderHook } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { resolveLanguage, tr, useAppLanguage, type Language } from "./index";
import { displayMessage, modeNames, tipText } from "../utils/format";
import { serviceMessage } from "./service";
import en from "./en.json";
import messages from "./service.json";

describe("interface language", () => {
  it("honors explicit choices and falls back to English on other systems", () => {
    for (const system of [
      "zh-CN",
      "zh-Hant-TW",
      "zh_HK",
      "zh",
      "cmn-Hans",
      "yue",
    ])
      expect(resolveLanguage("system", system)).toBe("zh-CN");
    for (const system of [
      "en",
      "en-GB",
      "es-MX",
      "ja-JP",
      "uk-UA",
      "unknown",
      "",
    ])
      expect(resolveLanguage("system", system)).toBe("en");
    expect(resolveLanguage("en", "zh-CN")).toBe("en");
    expect(resolveLanguage("zh-CN", "fr")).toBe("zh-CN");
  });
  it("keeps all substitutions in both catalogs", () => {
    for (const [key, value] of Object.entries(en)) {
      expect(value, key).not.toMatch(/\p{Script=Han}/u);
      expect(value.trim(), key).not.toBe("");
      expect((value.match(/\{\d+\}/g) ?? []).sort(), key).toEqual(
        (key.match(/\{\d+\}/g) ?? []).sort(),
      );
    }
    for (const [key, value] of Object.entries(messages)) {
      expect(value, key).not.toMatch(/\p{Script=Han}/u);
      expect(value.match(/%[swvd]/g), key).toEqual(key.match(/%[swvd]/g));
    }
  });
  it("localizes stored messages, dynamic labels and counts without editing data", () => {
    const { rerender } = renderHook((lang: Language) => useAppLanguage(lang), {
      initialProps: "en" as Language,
    });
    expect(document.documentElement.lang).toBe("en");
    expect(modeNames.quick).toBe("Quick");
    expect(tr("{0} 个分类", 1)).toBe("1 category");
    expect(tr("{0} 个分类", 0)).toBe("0 categories");
    expect(tr("打开历史 {0}", "{0}.test")).toBe("Open scan for {0}.test");
    expect(displayMessage("扫描结束: completed")).toBe(
      "Scan ended: Scan queue complete",
    );
    expect(displayMessage("访问 https://example.com/中文")).toBe(
      "Visiting https://example.com/中文",
    );
    expect(displayMessage("用户提供的规则")).toBe("用户提供的规则");
    expect(tipText("已访问 1 页，待访问 2 页")).toBe(
      "Pages visited: 1 · Queued: 2",
    );
    expect(
      serviceMessage(
        "本机 SOCKS5 代理 · 独立安全 DNS（检测到 Fake-IP 后回退）",
      ),
    ).toBe(
      "Local SOCKS5 proxy · Secure DNS (fallback after detecting a Fake IP)",
    );
    expect(serviceMessage("第 2 行：第 5 项：分类不存在")).toBe(
      "Line 2: Item 5: Category not found",
    );
    for (const key of Object.keys(messages)) {
      const rendered = serviceMessage(
        key.replace(/%[svw]/g, "example.com").replaceAll("%d", "7"),
      );
      expect(rendered, key).not.toMatch(/\p{Script=Han}/u);
    }
    rerender("zh-CN");
    expect(modeNames.quick).toBe("快速");
    expect(displayMessage("扫描结束: completed")).toBe(
      "扫描结束：完成当前扫描队列",
    );
  });
});
