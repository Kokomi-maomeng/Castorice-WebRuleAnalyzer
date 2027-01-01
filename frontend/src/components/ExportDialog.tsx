import OverflowTooltip from "./OverflowTooltip";
import { serviceMessage } from "../i18n/service";
import { locale, tr } from "../i18n";
import { Tooltip } from "@mui/material";
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import {
  Alert,
  Autocomplete,
  Box,
  Button,
  ButtonBase,
  Checkbox,
  Chip,
  CircularProgress,
  Collapse,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  FormControlLabel,
  IconButton,
  MenuItem,
  Pagination,
  Stack,
  Tab,
  Table,
  TableBody,
  TableCell,
  TableContainer,
  TableHead,
  TableRow,
  Tabs,
  TextField,
  Typography,
} from "@mui/material";
import {
  CloseRounded,
  ContentCopyRounded,
  DownloadRounded,
  EditRounded,
  ExpandMoreRounded,
  RefreshRounded,
  TuneRounded,
} from "@mui/icons-material";
import type {
  DomainRecord,
  ExportFormat,
  ExportJob,
  ExportResult,
  RuleCategory,
  RuleSource,
  ScanTask,
  Settings,
} from "../types";
import { useVerifiedExport } from "../hooks/useVerifiedExport";
import { api, download } from "../services/api";
import useRuleUpdates from "../hooks/useRuleUpdates";
import useRangeSelection from "../hooks/useRangeSelection";
import { moveListFocus, selectAllInList } from "../utils/selection";
import { errorMessage, ruleCatalogKey, tipText } from "../utils/format";
import ExportPopover, { type ExportMenu, RuleDownloads } from "./ExportPopover";
import ContextHelp from "./ContextHelp";
import SegmentedControl from "./SegmentedControl";
import NumberedTextEditor, { lineNumberText } from "./NumberedTextEditor";
import { exportFormats, type ExportPreferences } from "../utils/exportOptions";
import "../styles/export.css";

interface Props {
  preferences: ExportPreferences;
  onPreferencesChange: (value: ExportPreferences) => void;
  open?: boolean;
  onExited?: () => void;
  task: ScanTask;
  domains: DomainRecord[];
  settings: Settings;
  onClose: () => void;
  notify: (s: string) => void;
}
const suffixWarning =
  "已主动选择 DOMAIN-SUFFIX：这会包含观察 Hostname 的全部子域名，扩大匹配范围。";
const suffixHelp = () =>
  tr("后缀匹配会包含观察域名的全部子域名；默认精确 DOMAIN 更保守。");
const defaultFilename = "castorice-rules";
const scopes: { value: ExportJob["mode"]; label: string }[] = [
  {
    value: "observed",
    get label() {
      return tr("抓取结果");
    },
  },
  {
    value: "merged",
    get label() {
      return tr("抓取结果+开源规则库");
    },
  },
];
const formats = (Object.keys(exportFormats) as ExportFormat[]).map((value) => ({
  value,
  get label() {
    return exportFormats[value];
  },
}));
const ruleSourcesPath = "/rules/sources?compact=true";

function entryKey(entry: ExportResult["entries"][number]) {
  return `${entry.rule_type},${entry.rule_value}`;
}

type PageSize = number | "all";
const entryPageSizes = [30, 60, 100];
const contentPageSizes: PageSize[] = [200, 500, "all"];

function Pager(p: {
  count: number;
  filteredCount?: number;
  page: number;
  size: PageSize;
  selected?: number;
  onPage: (page: number) => void;
  onSize: (size: PageSize) => void;
}) {
  const isContent = p.selected === undefined;
  const label = isContent ? tr("每页行数") : tr("每页条目");
  const pages =
    p.size === "all" ? 0 : Math.ceil((p.filteredCount ?? p.count) / p.size);
  return (
    <Stack direction="row" className="preview-pager">
      {pages > 1 && (
        // MUI Pagination reports page numbers starting at one.
        <Pagination
          count={pages}
          page={p.page + 1}
          onChange={(_, value) => p.onPage(value - 1)}
          size="small"
          siblingCount={0}
          boundaryCount={1}
          getItemAriaLabel={(type, page) =>
            type === "page"
              ? tr("第 {0} 页", page)
              : type === "next"
                ? tr("下一页")
                : type === "previous"
                  ? tr("上一页")
                  : type === "first"
                    ? tr("第一页")
                    : tr("最后一页")
          }
        />
      )}
      <Stack direction="row" className="preview-page-options">
        <Typography
          variant="caption"
          color="text.secondary"
          className="preview-total"
          aria-label={isContent ? tr("总行数") : tr("选中条目数 / 总条目数")}
        >
          {isContent ? p.count : `${p.selected} / ${p.count}`}
        </Typography>
        <TextField
          select
          label={label}
          value={p.size}
          onChange={(e) =>
            p.onSize(e.target.value === "all" ? "all" : Number(e.target.value))
          }
        >
          {(isContent ? contentPageSizes : entryPageSizes).map((size) => (
            <MenuItem key={size} value={size}>
              {size === "all" ? tr("完整显示") : size}
            </MenuItem>
          ))}
        </TextField>
      </Stack>
    </Stack>
  );
}
export default function ExportDialog(p: Props) {
  const { settingsOpen, mode, suffix } = p.preferences;
  const categoryInput = useRef<HTMLInputElement>(null);
  const focusCategory = useRef(false);
  const [format, setFormat] = useState<ExportFormat>(p.settings.export_format);
  const [policy, setPolicy] = useState(p.settings.policy);
  const [filename, setFilename] = useState(defaultFilename);
  const [listOnly, setListOnly] = useState(false);
  const [rootsOnly, setRootsOnly] = useState(false);
  const plain = format === "domains";
  const [menu, setMenu] = useState<ExportMenu>();
  const closeMenu = useCallback(() => setMenu(undefined), []);
  function toggleMenu(kind: ExportMenu["kind"], anchor: HTMLElement) {
    setCategoryOpen(false);
    setMenu((old) => (old?.kind === kind ? undefined : { kind, anchor }));
  }
  const [categories, setCategories] = useState<RuleCategory[]>([]);
  const updates = useRuleUpdates();
  const { sources, setSources, revision } = updates;
  const inFlightSources = updates.pending ? sources : undefined;
  const [categoryIDs, setCategoryIDs] = useState<string[]>([]);
  const [excluded, setExcluded] = useState<Set<string>>(new Set());
  const [preview, setPreview] = useState<{
    result: ExportResult;
    format: ExportFormat;
    scope: string;
    key: string;
  }>();
  const [error, setError] = useState("");
  const [libraryError, setLibraryError] = useState("");
  const [loading, setLoading] = useState(false);
  const [loadingLibrary, setLoadingLibrary] = useState(true);
  const [loadingCategory, setLoadingCategory] = useState(false);
  const [reload, setReload] = useState(0);
  const [manualCopy, setManualCopy] = useState(false);
  const [editingKey, setEditingKey] = useState<string>();
  const [drafts, setDrafts] = useState<ReadonlyMap<string, string>>(
    () => new Map(),
  );
  const [tab, setTab] = useState(0);
  const [page, setPage] = useState(0);
  const [pageSize, setPageSize] = useState(30);
  const [contentPage, setContentPage] = useState(0);
  const [lineSize, setLineSize] = useState<PageSize>(200);
  const [query, setQuery] = useState("");
  const [stateFilter, setStateFilter] = useState("all");
  const [categoryQuery, setCategoryQuery] = useState("");
  const [categoryOpen, setCategoryOpen] = useState(false);
  const categoryRequest = useRef(0);
  const categoryLoading = useRef(false);
  const committedCategories = useRef(categoryIDs);
  const mounted = useRef(false);
  const entryScroll = useRef<HTMLDivElement>(null);
  const contentScroll = useRef<HTMLDivElement>(null);
  const editor = useRef<HTMLTextAreaElement>(null);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  const applyCategories = useCallback((items: RuleCategory[]) => {
    setCategories(items);
    setCategoryIDs((old) => {
      if (categoryLoading.current) return old;
      const next = old.filter((id) => items.some((item) => item.id === id));
      committedCategories.current = next;
      return next.length === old.length ? old : next;
    });
  }, []);

  // Other windows may manually change the local cache.
  useEffect(() => {
    const controller = new AbortController();
    let pending = false;
    let catalog = "";
    async function load() {
      if (pending || document.hidden) return;
      pending = true;
      try {
        const request = { signal: controller.signal };
        const sources =
          inFlightSources ??
          (await api<RuleSource[]>(ruleSourcesPath, "GET", undefined, request));
        if (controller.signal.aborted) return;
        if (!inFlightSources) setSources(sources);
        const nextCatalog = ruleCatalogKey(sources);
        if (catalog !== nextCatalog) {
          const c = await api<RuleCategory[]>(
            "/rules/categories",
            "GET",
            undefined,
            request,
          );
          if (controller.signal.aborted) return;
          catalog = nextCatalog;
          applyCategories(c);
        }
        setLibraryError("");
      } catch (e) {
        if (!controller.signal.aborted) setLibraryError(errorMessage(e));
      } finally {
        pending = false;
        if (!controller.signal.aborted) setLoadingLibrary(false);
      }
    }
    void load();
    const resume = () => {
      if (!document.hidden) void load();
    };
    document.addEventListener("visibilitychange", resume);
    const timer = setInterval(() => void load(), 3000);
    return () => {
      controller.abort();
      document.removeEventListener("visibilitychange", resume);
      clearInterval(timer);
    };
  }, [applyCategories, reload, revision, inFlightSources, setSources]);

  const selectedCategories = useMemo(
    () => categories.filter((c) => categoryIDs.includes(c.id)),
    [categories, categoryIDs],
  );
  const needsCategory = mode === "merged" && !categoryIDs.length;
  const previewMode = needsCategory ? "observed" : mode;
  const domainSnapshot = JSON.stringify(p.domains.map((d) => d.hostname));
  const categorySnapshot = JSON.stringify(
    Object.fromEntries(
      mode === "merged"
        ? categoryIDs.map((id) => {
            const c = categories.find((c) => c.id === id);
            return [
              id,
              c ? c.version + ":" + (c.content_hash || "") : "missing",
            ];
          })
        : [],
    ),
  );
  const filenameForExport = filename.trim() || defaultFilename;
  const language = locale();
  const job = useMemo<ExportJob>(
    () => ({
      ...(language === "en" ? { language } : {}),
      task_id: p.task.id,
      mode: previewMode,
      category_ids: previewMode === "merged" ? categoryIDs : [],
      category_versions: JSON.parse(categorySnapshot) as Record<string, string>,
      format,
      policy: format === "clash" ? policy : "",
      filename: filenameForExport,
      list_only: format === "clash" && listOnly,
      root_domains_only: format === "domains" && rootsOnly,
      // Preserve the original row keys when changing format. TXT ignores coverage.
      use_suffix: suffix,
      domains: JSON.parse(domainSnapshot) as string[],
      excluded: [...excluded],
    }),
    [
      p.task.id,
      language,
      domainSnapshot,
      previewMode,
      categoryIDs,
      categorySnapshot,
      format,
      policy,
      filenameForExport,
      listOnly,
      rootsOnly,
      suffix,
      excluded,
    ],
  );
  const key = useMemo(() => JSON.stringify(job), [job]);
  // Renaming the destination preserves the edit to the same generated content.
  const draftKey = useMemo(
    () => JSON.stringify({ ...job, filename: undefined }),
    [job],
  );
  const draft = drafts.get(draftKey);
  const editing = editingKey === draftKey;
  function updateDraft(content: string) {
    setDrafts((previous) => new Map(previous).set(draftKey, content));
  }
  const scope = useMemo(
    () =>
      JSON.stringify([
        job.task_id,
        job.mode,
        job.category_ids,
        job.category_versions,
        job.use_suffix,
        job.format === "domains",
        job.root_domains_only,
        job.domains,
      ]),
    [job],
  );
  const result = preview?.result;
  const currentScope = preview?.scope === scope && !loadingCategory;
  const totalEntries = result?.entries.length ?? 0;
  const totalSelected = useMemo(() => {
    if (!excluded.size) return totalEntries;
    return (
      result?.entries.reduce(
        (count, entry) => count + Number(!excluded.has(entryKey(entry))),
        0,
      ) ?? 0
    );
  }, [result?.entries, totalEntries, excluded]);
  const emptySelection =
    currentScope && totalEntries > 0 && totalSelected === 0;
  // Coalesce keystrokes, but respond promptly to clicks and the first preview.
  const lastText = useRef({ policy, filenameForExport });
  useEffect(() => {
    const typing =
      policy !== lastText.current.policy ||
      filenameForExport !== lastText.current.filenameForExport;
    lastText.current = { policy, filenameForExport };
    setError("");
    setLoading(!emptySelection);
    // An empty selection is a normal editing state. Keep its rows in place.
    if (loadingCategory || emptySelection) return;
    const controller = new AbortController();
    const timer = setTimeout(
      () => {
        void api<ExportResult>("/export", "POST", job, {
          signal: controller.signal,
        })
          .then((result) => {
            if (!controller.signal.aborted)
              setPreview({ result, scope, key, format: job.format });
          })
          .catch((e) => {
            if (!controller.signal.aborted) {
              setError(errorMessage(e));
              if (e instanceof Error && "status" in e && e.status === 409)
                setReload((v) => v + 1);
            }
          })
          .finally(() => {
            if (!controller.signal.aborted) setLoading(false);
          });
      },
      typing ? 180 : 35,
    );
    return () => {
      controller.abort();
      clearTimeout(timer);
    };
  }, [
    job,
    scope,
    key,
    loadingCategory,
    emptySelection,
    policy,
    filenameForExport,
  ]);

  async function choose(values: RuleCategory[]) {
    const request = ++categoryRequest.current;
    categoryLoading.current = true;
    setCategoryIDs(values.map((c) => c.id));
    setCategoryQuery("");
    setCategoryOpen(false);
    setLoadingCategory(true);
    setLibraryError("");
    try {
      const resolved: RuleCategory[] = [];
      for (const c of values)
        resolved.push(
          c.loaded
            ? c
            : await api<RuleCategory>(
                "/rules/load",
                "POST",
                { id: c.id },
                { timeoutMs: 95_000 },
              ),
        );
      if (!mounted.current || categoryRequest.current !== request) return;
      committedCategories.current = resolved.map((c) => c.id);
      setExcluded(new Set());
      setPage(0);
      setCategories((old) =>
        old.map((c) => resolved.find((r) => r.id === c.id) || c),
      );
    } catch (e) {
      if (mounted.current && categoryRequest.current === request) {
        setCategoryIDs(committedCategories.current);
        setLibraryError(errorMessage(e));
      }
    } finally {
      if (mounted.current && categoryRequest.current === request) {
        categoryLoading.current = false;
        setLoadingCategory(false);
      }
    }
  }

  // Keep the previous preview visible, but never copy or save stale output.
  const valid =
    !!result &&
    !emptySelection &&
    !needsCategory &&
    !error &&
    !(mode === "merged" && libraryError);
  const {
    verifying,
    verifiedCopy,
    prepareCopy,
    copyContentNow,
    withFreshResult,
  } = useVerifiedExport({
    job,
    key,
    result,
    draft,
    open: p.open ?? true,
    notify: p.notify,
    failed: (e) => {
      setError(errorMessage(e));
      setReload((v) => v + 1);
    },
  });
  const fresh =
    valid && !loading && !verifying && currentScope && preview?.key === key;
  // Small edits revalidate in a few frames. Show the disabled palette if
  // the server takes longer, without flashing between consecutive edits.
  const revalidating = valid && !fresh;
  const [slowRefresh, setSlowRefresh] = useState(false);
  useEffect(() => {
    if (!revalidating) {
      setSlowRefresh(false);
      return;
    }
    const timer = window.setTimeout(() => setSlowRefresh(true), 300);
    return () => window.clearTimeout(timer);
  }, [revalidating]);
  const entries = useMemo(() => {
    const q = query.trim().toLowerCase();
    return (
      result?.entries.filter((e) => {
        const observed =
          e.label === "本次抓取" ||
          e.label === "双方匹配" ||
          e.origins.some((o) => o.source === "observed");
        return (
          (stateFilter === "all" ||
            (stateFilter === "observed" && observed) ||
            (stateFilter === "library" && !observed) ||
            (stateFilter === "covered" && !!e.covered_by)) &&
          (!q ||
            `${e.rule_type},${e.rule_value} ${serviceMessage(e.label)} ${e.origins.map((o) => `${o.source}/${o.source_category}`).join(" ")}`
              .toLowerCase()
              .includes(q))
        );
      }) || []
    );
  }, [result, query, stateFilter]);
  const actualPage = Math.min(
    page,
    Math.max(0, Math.ceil(entries.length / pageSize) - 1),
  );
  const pageEntries = entries.slice(
    actualPage * pageSize,
    (actualPage + 1) * pageSize,
  );
  const pageSelected = pageEntries.filter(
    (e) => !excluded.has(entryKey(e)),
  ).length;
  const entryKeys = useMemo(() => entries.map(entryKey), [entries]);
  const setEntriesSelected = useCallback(
    (keys: readonly string[], selected: boolean) => {
      setExcluded((previous) => {
        const next = new Set(previous);
        for (const key of keys) {
          if (selected) next.delete(key);
          else next.add(key);
        }
        return next;
      });
    },
    [],
  );
  const selectEntry = useRangeSelection({
    keys: entryKeys,
    scope,
    isSelected: (key) => !excluded.has(key),
    onSelect: setEntriesSelected,
  });
  const content =
    emptySelection || preview?.format !== format || (plain && !currentScope)
      ? ""
      : (draft ?? result?.content ?? "");
  const lines = useMemo(
    () =>
      tab === 1 && !editing && !manualCopy && content
        ? content.replace(/\n$/, "").split("\n")
        : [],
    [tab, editing, manualCopy, content],
  );
  const actualContentPage =
    lineSize === "all"
      ? 0
      : Math.min(
          contentPage,
          Math.max(0, Math.ceil(lines.length / lineSize) - 1),
        );
  const contentStart = lineSize === "all" ? 0 : actualContentPage * lineSize;
  const contentEnd =
    lineSize === "all"
      ? lines.length
      : Math.min(contentStart + lineSize, lines.length);
  const contentPageText = useMemo(
    () => (tab === 1 ? lines.slice(contentStart, contentEnd).join("\n") : ""),
    [tab, lines, contentStart, contentEnd],
  );
  // Two text nodes keep even a complete export scrollable and searchable.
  const contentLineNumbers = useMemo(
    () => (tab === 1 ? lineNumberText(contentStart, contentEnd) : ""),
    [tab, contentStart, contentEnd],
  );
  useEffect(() => {
    if (page !== actualPage) setPage(actualPage);
  }, [page, actualPage]);
  useLayoutEffect(() => {
    entryScroll.current?.scrollTo?.(0, 0);
  }, [actualPage, pageSize, query, stateFilter]);
  useLayoutEffect(() => {
    setContentPage(0);
  }, [result?.content]);
  useLayoutEffect(() => {
    contentScroll.current?.scrollTo?.(0, 0);
  }, [actualContentPage, lineSize]);
  const hasRuleCategories = categories.length > 0;
  const validFilename = !window.castoriceDesktop || !!filename.trim();
  const canSaveFile = fresh && validFilename;
  function refreshLibrary() {
    setLoadingLibrary(true);
    setReload((v) => v + 1);
  }
  const scopeWarnings = [
    ...(p.task.status !== "completed" ||
    (p.task.summary &&
      (p.task.summary.connection_failed > 0 ||
        p.task.summary.http_error > 0 ||
        p.task.summary.unfinished > 0))
      ? [
          tr(
            "本次包含失败或未完成的请求。导出的是观察域名，可用于分流排障，不代表网站已成功访问或规则覆盖完整。",
          ),
        ]
      : []),
    ...(result?.warnings.filter((w) => w !== suffixWarning) || []),
  ];

  function toggleEditing() {
    if (editing) {
      setEditingKey(undefined);
      return;
    }
    if (!fresh || !result) return;
    if (draft === undefined) updateDraft(result.content);
    setManualCopy(false);
    setEditingKey(draftKey);
  }
  function copyContent() {
    if (!fresh || !result) return;
    if (mode === "merged" && verifiedCopy === undefined) {
      prepareCopy();
      return;
    }
    copyContentNow((e) => {
      setTab(1);
      setEditingKey(undefined);
      setManualCopy(true);
      p.notify(errorMessage(e));
    });
  }

  return (
    <Dialog
      aria-labelledby="export-dialog-title"
      slotProps={{ transition: { onExited: p.onExited } }}
      open={p.open ?? true}
      onClose={(_, reason) => {
        if (menu && reason === "escapeKeyDown") {
          menu.anchor.focus({ preventScroll: true });
          closeMenu();
        } else p.onClose();
      }}
      maxWidth="lg"
      fullWidth
      className="export-dialog"
    >
      <DialogTitle id="export-dialog-heading" className="export-title">
        <OverflowTooltip title={tr("预览与导出规则")}>
          <Box component="span" id="export-dialog-title">
            {tr("预览与导出规则")}
          </Box>
        </OverflowTooltip>
        {scopeWarnings.length > 0 && (
          <ContextHelp
            label={tr("查看抓取与范围提示")}
            className="export-hint"
            warning
          >
            {scopeWarnings.map(tipText).join("\n\n")}
          </ContextHelp>
        )}
        <OverflowTooltip title={tr("导出设置")} selector=".export-toggle-label">
          <Button
            size="small"
            aria-label={tr("导出设置")}
            startIcon={<TuneRounded />}
            endIcon={
              <ExpandMoreRounded
                sx={{
                  transform: settingsOpen ? "rotate(180deg)" : "none",
                  transition: (theme) =>
                    theme.transitions.create("transform", {
                      duration: theme.transitions.duration.short,
                    }),
                }}
              />
            }
            aria-expanded={settingsOpen}
            aria-controls="export-settings"
            sx={{ ml: "auto", flexShrink: 0 }}
            onClick={() => {
              if (settingsOpen) {
                setCategoryOpen(false);
                closeMenu();
              }
              p.onPreferencesChange({
                ...p.preferences,
                settingsOpen: !settingsOpen,
              });
            }}
          >
            <span className="export-toggle-label">{tr("导出设置")}</span>
          </Button>
        </OverflowTooltip>
        <IconButton
          aria-label={tr("关闭导出")}
          onClick={p.onClose}
          size="small"
        >
          <CloseRounded />
        </IconButton>
      </DialogTitle>
      <DialogContent
        dividers
        sx={{ display: "flex", flexDirection: "column", minHeight: 0 }}
      >
        <Collapse
          in={settingsOpen}
          onEntered={() => {
            if (focusCategory.current) categoryInput.current?.focus();
            focusCategory.current = false;
          }}
          onExit={() => {
            focusCategory.current = false;
          }}
          className="export-settings-collapse"
          slotProps={{
            root: { id: "export-settings", inert: !settingsOpen },
            wrapperInner: { className: "export-settings" },
          }}
        >
          <Box className="export-primary-controls">
            <SegmentedControl
              label={tr("导出范围")}
              className="export-scope"
              options={scopes}
              value={mode}
              onChange={(next) => {
                p.onPreferencesChange({ ...p.preferences, mode: next });
                setStateFilter("all");
                setExcluded((old) => (old.size ? new Set() : old));
                setPage(0);
              }}
            />
            <Box className="export-format">
              <SegmentedControl
                label={tr("输出格式")}
                options={formats.map((option) => {
                  const kind = option.value;
                  if (kind !== "clash" && kind !== "domains") return option;
                  return {
                    ...option,
                    disclosure: {
                      controls: kind + "-options",
                      expanded: menu?.kind === kind,
                      toggle: (anchor: HTMLInputElement) =>
                        toggleMenu(kind, anchor),
                    },
                  };
                })}
                value={format}
                onChange={(next) => {
                  closeMenu();
                  if (next === "domains" && stateFilter === "covered") {
                    setStateFilter("all");
                    setPage(0);
                  }
                  setFormat(next);
                }}
              />
            </Box>
          </Box>
          {mode === "merged" && (
            <Box className="export-library">
              <Box className="export-category-row">
                <Autocomplete
                  multiple
                  size="small"
                  options={categories}
                  value={selectedCategories}
                  inputValue={categoryQuery}
                  onInputChange={(_, value, reason) => {
                    // MUI's reset on new option/value objects must not erase typing.
                    if (reason === "input" || reason === "clear")
                      setCategoryQuery(value);
                  }}
                  open={categoryOpen && !!categoryQuery.trim()}
                  onOpen={() => setCategoryOpen(true)}
                  onClose={() => setCategoryOpen(false)}
                  loading={loadingLibrary || loadingCategory}
                  loadingText={
                    loadingCategory
                      ? tr("正在下载并验证分类…")
                      : tr("正在读取规则分类…")
                  }
                  noOptionsText={
                    hasRuleCategories
                      ? tr("没有匹配的分类，请换个名称搜索")
                      : libraryError
                        ? tr("暂时无法读取分类，可重试")
                        : tr("本地暂无可用的规则分类")
                  }
                  getOptionLabel={(c) => `${c.name} · ${c.source}`}
                  getOptionKey={(c) => c.id}
                  isOptionEqualToValue={(a, b) => a.id === b.id}
                  filterOptions={(options, state) => {
                    const q = state.inputValue.trim().toLowerCase();
                    if (!q) return [];
                    return options
                      .filter((c) =>
                        `${c.name} ${c.source}`.toLowerCase().includes(q),
                      )
                      .sort(
                        (a, b) =>
                          Number(b.name.toLowerCase() === q) -
                            Number(a.name.toLowerCase() === q) ||
                          Number(b.name.toLowerCase().startsWith(q)) -
                            Number(a.name.toLowerCase().startsWith(q)),
                      )
                      .slice(0, 80);
                  }}
                  onChange={(_, values) => void choose(values)}
                  renderValue={(values, getItemProps) => (
                    <Box className="export-category-tags">
                      {values.map((c, index) => {
                        const { key, ...props } = getItemProps({ index });
                        return (
                          <OverflowTooltip
                            key={key}
                            selector=".MuiChip-label"
                            title={`${c.name} · ${c.source}`}
                          >
                            <Chip
                              {...props}
                              label={`${c.name} · ${c.source}`}
                              size="small"
                            />
                          </OverflowTooltip>
                        );
                      })}
                    </Box>
                  )}
                  renderInput={(params) => (
                    <TextField
                      {...params}
                      inputRef={categoryInput}
                      label={tr("规则分类")}
                      error={
                        !loadingLibrary && !libraryError && !hasRuleCategories
                      }
                      required
                      slotProps={{
                        ...params.slotProps,
                        htmlInput: {
                          ...params.slotProps.htmlInput,
                          "aria-label": tr("规则分类"),
                        },
                      }}
                      placeholder={tr("搜索分类名称，如 Facebook")}
                    />
                  )}
                  renderOption={(props, option, state) => {
                    const { key, ...rest } = props;
                    return (
                      <li key={key} {...rest}>
                        <Checkbox
                          checked={state.selected}
                          size="small"
                          tabIndex={-1}
                          disableRipple
                          sx={{ pointerEvents: "none" }}
                        />
                        <Box sx={{ minWidth: 0 }}>
                          <Typography
                            variant="body2"
                            sx={{ overflowWrap: "anywhere" }}
                          >
                            {option.name}
                          </Typography>
                          <Typography variant="caption" color="text.secondary">
                            {option.source} ·{" "}
                            {option.loaded
                              ? tr("{0} 条", option.rule_count)
                              : tr("按需下载")}
                            {option.broad ? tr(" · 通用集合") : ""}
                          </Typography>
                        </Box>
                      </li>
                    );
                  }}
                />
                <Box className="export-download-anchor">
                  <Button
                    variant="outlined"
                    className="export-download-library"
                    aria-label={tr("下载规则库")}
                    aria-expanded={menu?.kind === "library"}
                    aria-controls={
                      menu?.kind === "library" ? "export-downloads" : undefined
                    }
                    sx={{ flexShrink: 0 }}
                    startIcon={<DownloadRounded />}
                    onClick={(event) =>
                      toggleMenu("library", event.currentTarget)
                    }
                  >
                    <span>{tr("下载规则库")}</span>
                  </Button>
                </Box>
              </Box>
              {libraryError && (
                <Alert
                  severity="error"
                  sx={{ mt: 1 }}
                  action={
                    <Button onClick={refreshLibrary}>{tr("重试")}</Button>
                  }
                >
                  {tipText(libraryError)}
                </Alert>
              )}
            </Box>
          )}
        </Collapse>
        {needsCategory && !settingsOpen && (
          <Button
            size="small"
            sx={{ alignSelf: "flex-start" }}
            aria-controls="export-settings"
            onClick={() => {
              focusCategory.current = true;
              p.onPreferencesChange({ ...p.preferences, settingsOpen: true });
            }}
          >
            {tr("选择分类以合并导出")}
          </Button>
        )}
        {error && (
          <Alert
            severity="error"
            sx={{ mb: 1 }}
            action={
              <Button onClick={() => setExcluded(new Set())}>
                {tr("恢复选择")}
              </Button>
            }
          >
            {tipText(error)}
          </Alert>
        )}
        <Box className="export-preview-header" sx={{ borderColor: "divider" }}>
          <Box className="export-preview-tabs">
            <Tabs
              aria-label={tr("导出预览")}
              selectionFollowsFocus
              value={tab}
              onChange={(_, value) => {
                setTab(value);
                setEditingKey(undefined);
                setManualCopy(false);
              }}
            >
              <Tab
                label={tr("条目与来源")}
                id="export-entries-tab"
                aria-controls="export-entries"
              />
              <Tab
                label={tr("文件内容")}
                id="export-content-tab"
                aria-controls="export-content"
              />
            </Tabs>
            {tab === 1 && (
              <Tooltip
                describeChild
                title={
                  editing ? tr("退出编辑") : fresh ? tr("编辑文件内容") : ""
                }
              >
                <IconButton
                  size="small"
                  aria-label={tr("编辑文件内容")}
                  aria-pressed={editing}
                  aria-controls="export-content"
                  color={editing ? "primary" : "default"}
                  disabled={!editing && !fresh}
                  onClick={toggleEditing}
                >
                  <EditRounded fontSize="small" />
                </IconButton>
              </Tooltip>
            )}
          </Box>
          <Stack direction="row" className="export-summary">
            {plain ? (
              <Typography
                variant="body2"
                color="text.secondary"
                className="domain-output-summary"
              >
                {rootsOnly ? tr("仅保留主域名") : tr("每行一个完整域名")}
              </Typography>
            ) : (
              <Stack direction="row" sx={{ alignItems: "center" }}>
                <FormControlLabel
                  className="suffix-option"
                  sx={{
                    borderColor: suffix ? "primary.main" : "divider",
                    bgcolor: suffix ? "action.selected" : "transparent",
                    color: suffix ? "primary.main" : "text.primary",
                    "&:hover": { bgcolor: "action.hover" },
                  }}
                  control={
                    <Checkbox
                      size="small"
                      checked={suffix}
                      onChange={(_, checked) => {
                        p.onPreferencesChange({
                          ...p.preferences,
                          suffix: checked,
                        });
                        setExcluded(new Set());
                        setPage(0);
                      }}
                    />
                  }
                  label={
                    <Typography variant="body2">
                      {tr("域名范围使用 DOMAIN-SUFFIX")}
                    </Typography>
                  }
                />
                <ContextHelp
                  label={tr("查看 DOMAIN-SUFFIX 提示")}
                  className="export-hint"
                  warning={suffix}
                >
                  {suffix
                    ? tr(suffixWarning) + " " + suffixHelp()
                    : suffixHelp()}
                </ContextHelp>
              </Stack>
            )}
            {result && !error && (
              <Stack direction="row" className="preview-counts">
                <Chip
                  label={tr(
                    plain ? "已合并 {0} 条" : "重复或覆盖（去重）{0} 条",
                    emptySelection ? 0 : result.duplicate_or_covered,
                  )}
                />
                <Chip
                  label={
                    (draft !== undefined && draft !== result.content
                      ? tr("原预览")
                      : tr("最终导出")) +
                    " " +
                    tr("{0} 条", emptySelection ? 0 : result.final_rules)
                  }
                  color="primary"
                />
              </Stack>
            )}
          </Stack>
        </Box>
        {!result && (
          <Stack
            sx={{
              minHeight: 130,
              flex: 1,
              alignItems: "center",
              justifyContent: "center",
              gap: 1,
            }}
          >
            <Typography color="text.secondary">
              {loading
                ? tr("正在计算合并与覆盖关系…")
                : tr("调整选择后查看预览")}
            </Typography>
            {loading && <CircularProgress size={20} />}
          </Stack>
        )}
        {result && tab === 0 && (
          <Box
            role="tabpanel"
            id="export-entries"
            aria-labelledby="export-entries-tab"
            className="preview-panel"
            aria-busy={loading}
            onKeyDown={(event) =>
              selectAllInList(event, () => {
                if (currentScope) setEntriesSelected(entryKeys, true);
              })
            }
          >
            <Stack direction="row" className="preview-toolbar">
              <TextField
                placeholder={tr("搜索规则、域名或来源分类")}
                value={query}
                onChange={(e) => {
                  setQuery(e.target.value);
                  setPage(0);
                }}
                slotProps={{ htmlInput: { "aria-label": tr("搜索预览条目") } }}
                sx={{ flex: 1, minWidth: 160 }}
              />
              <TextField
                select
                label={tr("显示条目")}
                value={stateFilter}
                onChange={(e) => {
                  setStateFilter(e.target.value);
                  setPage(0);
                }}
                sx={{ minWidth: 130 }}
              >
                <MenuItem value="all">{tr("全部条目")}</MenuItem>
                <MenuItem value="observed">{tr("本次抓取")}</MenuItem>
                {!plain && <MenuItem value="covered">{tr("被覆盖")}</MenuItem>}
                {mode === "merged" && (
                  <MenuItem value="library">{tr("规则库补充")}</MenuItem>
                )}
              </TextField>
              <Button
                size="small"
                variant="contained"
                startIcon={<RefreshRounded />}
                disabled={!excluded.size}
                sx={{
                  "&.Mui-disabled": {
                    outline: "1px dashed var(--app-disabled-outline)",
                    outlineOffset: "-1px",
                  },
                }}
                onClick={() => setExcluded(new Set())}
              >
                {tr("恢复全选")}
              </Button>
            </Stack>
            <TableContainer
              ref={entryScroll}
              className="preview-scroll scroll-region"
              role="region"
              aria-label={tr("预览条目列表")}
              onKeyDown={(event) =>
                moveListFocus(event, [
                  "tbody input[type=checkbox]:not(:disabled)",
                ])
              }
              tabIndex={0}
            >
              <Table size="small" stickyHeader sx={{ tableLayout: "fixed" }}>
                <TableHead>
                  <TableRow>
                    <TableCell padding="checkbox">
                      <Checkbox
                        checked={
                          pageEntries.length > 0 &&
                          pageSelected === pageEntries.length
                        }
                        indeterminate={
                          pageSelected > 0 && pageSelected < pageEntries.length
                        }
                        disabled={!currentScope || !pageEntries.length}
                        size="small"
                        slotProps={{ input: { "aria-label": tr("选择本页") } }}
                        onChange={(_, checked) =>
                          setEntriesSelected(pageEntries.map(entryKey), checked)
                        }
                      />
                    </TableCell>
                    <TableCell sx={{ width: "46%" }}>
                      {plain ? tr("域名") : tr("类型 / 域名")}
                    </TableCell>
                    <TableCell>
                      {plain ? tr("条目来源") : tr("来源与覆盖关系")}
                    </TableCell>
                  </TableRow>
                </TableHead>
                <TableBody>
                  {pageEntries.map((entry) => {
                    const key = entryKey(entry);
                    const display = plain ? entry.rule_value : key;
                    return (
                      <TableRow
                        key={key}
                        className="preview-row"
                        data-selectable={currentScope}
                        data-selected={!excluded.has(key)}
                        tabIndex={-1}
                        onMouseDown={(event) => {
                          if (event.shiftKey) event.preventDefault();
                        }}
                        onClick={(event) => {
                          if (!currentScope) return;
                          if (
                            !event.currentTarget.contains(
                              document.activeElement,
                            )
                          )
                            event.currentTarget.focus({ preventScroll: true });
                          selectEntry(key, event.shiftKey);
                        }}
                      >
                        <TableCell padding="checkbox">
                          <Checkbox
                            size="small"
                            disabled={!currentScope}
                            checked={!excluded.has(key)}
                            slotProps={{
                              input: { "aria-label": tr("导出 {0}", display) },
                            }}
                          />
                        </TableCell>
                        <TableCell sx={{ overflowWrap: "anywhere" }}>
                          <ButtonBase
                            className="preview-entry"
                            tabIndex={-1}
                            disabled={!currentScope}
                          >
                            <code>{display}</code>
                            {plain && rootsOnly && entry.output_domain && (
                              <code className="output-domain">
                                {" "}
                                → {entry.output_domain}
                              </code>
                            )}
                          </ButtonBase>
                          {entry.risk && (
                            <Typography
                              color="warning.main"
                              variant="caption"
                              sx={{ display: "block" }}
                            >
                              {serviceMessage(entry.risk)}
                            </Typography>
                          )}
                        </TableCell>
                        <TableCell sx={{ overflowWrap: "anywhere" }}>
                          <Chip
                            label={serviceMessage(entry.label)}
                            color={
                              entry.label === "本次抓取"
                                ? "default"
                                : "secondary"
                            }
                            variant="outlined"
                          />
                          <Typography
                            component="span"
                            variant="caption"
                            color="text.secondary"
                            sx={{ ml: 0.75 }}
                          >
                            {entry.origins
                              .filter((o) => o.source !== "observed")
                              .map(
                                (o) =>
                                  `${o.source}/${o.source_category} @ ${o.source_version.slice(0, 8)}`,
                              )
                              .join(tr("；"))}
                          </Typography>
                          <Collapse
                            in={!plain && !!entry.covered_by && !emptySelection}
                            mountOnEnter
                            unmountOnExit
                          >
                            <Typography
                              variant="caption"
                              color="text.secondary"
                            >
                              {tr(
                                "由 {0} 覆盖，不重复输出。取消上层规则后会恢复",
                                entry.covered_by,
                              )}
                            </Typography>
                          </Collapse>
                        </TableCell>
                      </TableRow>
                    );
                  })}
                  {!pageEntries.length && (
                    <TableRow>
                      <TableCell colSpan={3} sx={{ textAlign: "center", p: 3 }}>
                        {tr("没有符合筛选条件的条目")}
                      </TableCell>
                    </TableRow>
                  )}
                </TableBody>
              </Table>
            </TableContainer>
            <Pager
              count={totalEntries}
              filteredCount={entries.length}
              page={actualPage}
              size={pageSize}
              selected={totalSelected}
              onPage={setPage}
              onSize={(size) => {
                if (size === "all") return;
                setPageSize(size);
                setPage(0);
              }}
            />
          </Box>
        )}
        {result && tab === 1 && (
          <Box
            role="tabpanel"
            id="export-content"
            aria-labelledby="export-content-tab"
            aria-busy={loading}
            className="preview-panel"
          >
            {manualCopy ? (
              <>
                <NumberedTextEditor
                  editorRef={editor}
                  label={tr("可手动复制的完整规则")}
                  value={fresh ? (draft ?? verifiedCopy ?? result.content) : ""}
                  autoFocus
                />
                <Button size="small" onClick={() => setManualCopy(false)}>
                  {tr("返回文件预览")}
                </Button>
              </>
            ) : editing ? (
              <NumberedTextEditor
                editorRef={editor}
                label={tr("规则文件内容编辑区")}
                value={content}
                onChange={updateDraft}
                autoFocus
              />
            ) : (
              <>
                <Box
                  ref={contentScroll}
                  className="preview-scroll content-preview"
                  tabIndex={0}
                  role="region"
                  aria-label={tr("规则文件预览")}
                  sx={{ bgcolor: "action.hover", borderRadius: 1 }}
                >
                  <Box className="preview-text-grid">
                    <pre className="line-number" aria-hidden="true">
                      {contentLineNumbers}
                    </pre>
                    <pre className="preview-file-text">{contentPageText}</pre>
                  </Box>
                </Box>
                <Pager
                  count={lines.length}
                  page={actualContentPage}
                  size={lineSize}
                  onPage={setContentPage}
                  onSize={(size) => {
                    setLineSize(size);
                    setContentPage(0);
                  }}
                />
              </>
            )}
          </Box>
        )}
      </DialogContent>
      <DialogActions
        className="export-actions"
        disableSpacing
        aria-busy={loading || verifying || loadingCategory}
        sx={{
          px: 2,
          py: 1.25,
          flexWrap: "wrap",
          gap: 0.5,
          ...(revalidating &&
            !slowRefresh && {
              "& .export-copy-action.Mui-disabled": {
                color: "primary.main",
                bgcolor: "transparent",
              },
              ...(validFilename && {
                "& > .MuiButton-text.Mui-disabled": {
                  color: "primary.main",
                  bgcolor: "transparent",
                },
                "& .MuiButton-contained.Mui-disabled": {
                  bgcolor: "primary.main",
                  color: "primary.contrastText",
                },
              }),
            }),
        }}
      >
        {result?.attribution && (
          <Button
            disabled={!canSaveFile}
            onClick={() =>
              withFreshResult((current) =>
                download(
                  current.attribution,
                  current.filename + ".sources.txt",
                  "text/plain",
                ).then((path) =>
                  p.notify(
                    path ? tr("已保存至 ") + path : tr("已生成来源说明"),
                  ),
                ),
              )
            }
          >
            {tr("下载来源说明")}
          </Button>
        )}
        <Box className="export-save-controls" data-merged={mode === "merged"}>
          <Button
            className="export-copy-action"
            startIcon={<ContentCopyRounded />}
            disabled={!fresh}
            onClick={copyContent}
          >
            {mode === "merged" && verifiedCopy === undefined
              ? tr("校验并准备复制")
              : mode === "merged"
                ? tr("复制已核对快照")
                : tr("复制内容")}
          </Button>
          <TextField
            className="export-filename"
            label={tr("文件名称")}
            placeholder={defaultFilename}
            value={filename}
            onChange={(e) => setFilename(e.target.value)}
          />
          <Button
            variant="contained"
            startIcon={<DownloadRounded />}
            disabled={!canSaveFile}
            onClick={() =>
              withFreshResult((current) =>
                download(
                  draft ?? current.content,
                  current.filename,
                  current.mime,
                ).then((path) =>
                  p.notify(
                    path
                      ? tr("已保存至 {0}", path)
                      : tr("已生成 {0}", current.filename),
                  ),
                ),
              )
            }
          >
            {window.castoriceDesktop ? tr("保存到软件目录") : tr("下载文件")}
          </Button>
        </Box>
      </DialogActions>
      {menu && (
        <ExportPopover key={menu.kind} menu={menu} onClose={closeMenu}>
          {menu.kind !== "library" ? (
            <div className="export-format-options">
              {menu.kind === "clash" && (
                <TextField
                  size="small"
                  fullWidth
                  label={tr("策略组名称")}
                  value={policy}
                  onChange={(e) => setPolicy(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter" && !e.nativeEvent.isComposing) {
                      menu.anchor.focus({ preventScroll: true });
                      closeMenu();
                    }
                  }}
                />
              )}
              <ButtonBase
                component="label"
                role="presentation"
                tabIndex={-1}
                className="format-check"
                sx={{
                  "&:hover": { bgcolor: "action.hover" },
                  "&:active": { bgcolor: "action.selected" },
                }}
              >
                <Checkbox
                  size="small"
                  disableRipple
                  checked={menu.kind === "clash" ? listOnly : rootsOnly}
                  onChange={(_, checked) => {
                    if (menu.kind === "clash") setListOnly(checked);
                    else setRootsOnly(checked);
                  }}
                />
                <Typography component="span" variant="body2">
                  {menu.kind === "clash"
                    ? tr("只输出规则列表（不含 rules:）")
                    : tr("仅保留主域名")}
                </Typography>
              </ButtonBase>
              {menu.kind === "domains" && (
                <Typography variant="caption" color="text.secondary">
                  {tr("去掉子域名，按可注册域名合并去重")}
                  <code>api.example.com → example.com</code>
                </Typography>
              )}
            </div>
          ) : (
            <RuleDownloads
              sources={sources}
              loading={loadingLibrary}
              error={libraryError}
              updates={updates}
              onRetry={refreshLibrary}
              onClose={() => {
                menu.anchor.focus({ preventScroll: true });
                closeMenu();
              }}
            />
          )}
        </ExportPopover>
      )}
    </Dialog>
  );
}
