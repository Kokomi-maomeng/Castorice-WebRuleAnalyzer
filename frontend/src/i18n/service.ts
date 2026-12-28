import { locale } from "./index";
import catalog from "./service.json";

// The service and older databases store generated messages in Chinese. Restrict
// translation to known messages in display fields. Never traverse scan data.
const translations: Readonly<Record<string, string>> = catalog;
const entries = Object.entries(translations);
const prefixes = entries.filter(
  ([key]) => key.endsWith(" ") && key !== "本机 ",
);
const suffixes = entries.filter(([key]) => /^( 是|，|（)/.test(key));
const token = /%[dswv]/g;
const formats = entries
  .filter(([key]) => /%[dswv]/.test(key))
  .map(([key, english]) => {
    const pattern = key
      .split(/(%[dswv])/)
      .map((s, i) =>
        i % 2
          ? s === "%d"
            ? "(\\d+)"
            : "([\\s\\S]*?)"
          : s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"),
      )
      .join("");
    return { pattern: new RegExp("^" + pattern + "$"), english };
  });

function translate(value: string, depth: number): string {
  if (!value || !/\p{Script=Han}/u.test(value) || depth > 5) return value;
  if (Object.hasOwn(translations, value)) return translations[value];
  const nested = (part: string) => translate(part, depth + 1);
  const proxy = /^本机 (HTTPS?|SOCKS5?) 代理$/.exec(value);
  if (proxy) return translations["本机 "] + proxy[1] + translations[" 代理"];
  if (value.includes(" · ") && / · (系统 DNS|独立安全 DNS)/.test(value))
    return value.split(" · ").map(nested).join(" · ");
  for (const [key, text] of prefixes)
    if (value.startsWith(key)) return text + nested(value.slice(key.length));
  for (const [key, text] of suffixes)
    if (value.endsWith(key)) return nested(value.slice(0, -key.length)) + text;
  for (const { pattern, english } of formats) {
    const match = pattern.exec(value);
    if (!match) continue;
    let index = 0;
    const format =
      match[2] === "1"
        ? english.replace("parsing warnings", "parsing warning")
        : english;
    return format.replace(token, () => nested(match[++index]));
  }
  return value;
}
export function serviceMessage(value: string): string {
  return locale() === "en" ? translate(value, 0) : value;
}
