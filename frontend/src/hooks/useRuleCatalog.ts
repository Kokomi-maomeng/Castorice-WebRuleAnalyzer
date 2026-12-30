import { useState, useEffect, useRef } from "react";
import type { RuleCategory, RuleSource } from "../types";
import type { RuleUpdates } from "./useRuleUpdates";
import { api } from "../services/api";
import { errorMessage, ruleCatalogKey } from "../utils/format";
export function useRuleCatalog(
  updates: RuleUpdates,
  query: string,
  clearing: boolean,
) {
  const { sources, setSources, revision } = updates;
  const inFlightSources = updates.pending ? sources : undefined;
  const [categories, setCategories] = useState<RuleCategory[]>([]);
  const [catalogError, setCatalogError] = useState("");
  useEffect(() => {
    if (clearing) return;
    const controller = new AbortController();
    let catalog: string | undefined;
    let pending = false;
    async function reload() {
      if (pending || document.hidden) return;
      pending = true;
      try {
        const request = { signal: controller.signal };
        const s =
          inFlightSources ??
          (await api<RuleSource[]>(
            "/rules/sources?compact=true",
            "GET",
            undefined,
            request,
          ));
        if (controller.signal.aborted) return;
        if (!inFlightSources) setSources(s);
        const key = ruleCatalogKey(s);
        if (key === catalog) {
          setCatalogError("");
          return;
        }
        const c = await api<RuleCategory[]>(
          "/rules/categories?q=" + encodeURIComponent(query.trim()),
          "GET",
          undefined,
          request,
        );
        if (controller.signal.aborted) return;
        catalog = key;
        setCategories(c);
        setCatalogError("");
      } catch (e) {
        if (controller.signal.aborted) return;
        // A failed new search must not show the preceding query's matches.
        if (catalog === undefined) setCategories([]);
        setCatalogError(errorMessage(e));
      } finally {
        pending = false;
      }
    }
    const timer = setTimeout(() => void reload(), 180);
    const interval = setInterval(() => void reload(), 3000);
    const resume = () => {
      if (!document.hidden) void reload();
    };
    document.addEventListener("visibilitychange", resume);
    return () => {
      document.removeEventListener("visibilitychange", resume);
      controller.abort();
      clearTimeout(timer);
      clearInterval(interval);
    };
  }, [query, revision, inFlightSources, setSources, clearing]);
  return { categories, setCategories, catalogError, setCatalogError };
}

// Keep at most one license per source. A compact refresh must not clear the open dialog.
export function useLicense(source: RuleSource | undefined, open: boolean) {
  const cache = useRef(new Map<string, { key: string; text: string }>());
  const [result, setResult] = useState<{
    key: string;
    text?: string;
    error?: string;
  }>();
  const id = source?.id;
  const key = JSON.stringify([id, source?.version, source?.license_url]);
  const inline = source?.license_text;
  useEffect(() => {
    if (!open || !id) return;
    const cached = cache.current.get(id);
    if (inline || cached?.key === key) {
      const data = { key, text: inline || cached?.text || "" };
      cache.current.set(id, data);
      setResult(data);
      return;
    }
    setResult(undefined);
    const request = new AbortController();
    void api<RuleSource>(
      "/rules/sources/" + encodeURIComponent(id) + "/license",
      "GET",
      undefined,
      { signal: request.signal },
    )
      .then((s) => {
        if (request.signal.aborted) return;
        if (JSON.stringify([s.id, s.version, s.license_url]) !== key) {
          setResult({ key });
          return;
        }
        const data = { key, text: s.license_text || "" };
        cache.current.set(id, data);
        setResult(data);
      })
      .catch((e) => {
        if (!request.signal.aborted) setResult({ key, error: errorMessage(e) });
      });
    return () => request.abort();
  }, [open, id, key, inline]);
  return id && result?.key !== key ? undefined : (result ?? { key });
}
