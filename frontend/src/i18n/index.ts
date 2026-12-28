import { useLayoutEffect, useState } from "react";
import english from "./en.json";
import type { Settings } from "../types";

export type Language = NonNullable<Settings["language"]>;
type Locale = Exclude<Language, "system">;
export type MessageKey = keyof typeof english;

export function resolveLanguage(preference: Language, system: string): Locale {
  if (preference !== "system") return preference;
  return /^(zh|cmn|yue)(?:[-_]|$)/i.test(system) ? "zh-CN" : "en";
}

function systemLanguage() {
  return window.castoriceDesktop?.systemLanguage || navigator.language || "en";
}

const saved = document.querySelector<HTMLMetaElement>(
  'meta[name="ui-language"]',
)?.content;
const initial = saved === "zh-CN" || saved === "en" ? saved : "system";
let active = resolveLanguage(initial, systemLanguage());
export const locale = () => active;

// One language per window. The entry document provides the preference before
// the settings request returns, including on a fresh WebView profile.
export function useAppLanguage(preference: Language = initial) {
  const [language, setLanguage] = useState(locale);
  useLayoutEffect(() => {
    function apply() {
      active = resolveLanguage(preference, systemLanguage());
      document.documentElement.lang = active;
      document.title = "Castorice-WebRuleAnalyzer · " + tr("Web分流规则分析器");
      setLanguage(active);
    }
    apply();
    window.addEventListener("languagechange", apply);
    return () => window.removeEventListener("languagechange", apply);
  }, [preference]);
  return language;
}

export function tr(
  key: MessageKey,
  ...values: (string | number | null | undefined)[]
): string {
  const source = active === "en" ? english[key] : key;
  if (!values.length) return source;
  // Interpolate once so placeholders inside a supplied URL or file name stay literal.
  return source.replace(/\{(\d+)(?::(s|es|ies))?\}/g, (_, index, suffix) => {
    const value = values[Number(index)];
    if (!suffix) return String(value ?? "");
    if (Number(value) !== 1) return suffix;
    return suffix === "ies" ? "y" : "";
  });
}
