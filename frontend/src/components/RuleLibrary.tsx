import { tr } from "../i18n";
import { moveListFocus } from "../utils/selection";
import {
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type CSSProperties,
} from "react";
import NumberedTextEditor, { SelectAllTextButton } from "./NumberedTextEditor";
import RuleLibraryDivider from "./RuleLibraryDivider";
import RuleLibrarySettings from "./RuleLibrarySettings";
import useRuleUpdates from "../hooks/useRuleUpdates";
import {
  Alert,
  Box,
  Button,
  CircularProgress,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  IconButton,
  LinearProgress,
  Link,
  MenuItem,
  Stack,
  TextField,
  Typography,
} from "@mui/material";
import {
  CloseRounded,
  ContentCopyRounded,
  KeyboardDoubleArrowRightRounded,
  SettingsRounded,
} from "@mui/icons-material";
import type { RuleCategory, RuleSource } from "../types";
import { api, copy } from "../services/api";
import { errorMessage, ruleCatalogKey, tipText } from "../utils/format";
import "../styles/rule-library.css";
interface Props {
  open?: boolean;
  onExited?: () => void;
  onClose: () => void;
  notify: (s: string) => void;
  zoom?: number;
}
export default function RuleLibrary(p: Props) {
  const updates = useRuleUpdates();
  const { sources, setSources, revision } = updates;
  const inFlightSources = updates.pending ? sources : undefined;
  const [categories, setCategories] = useState<RuleCategory[]>([]);
  const [query, setQuery] = useState("");
  const [sourceFilter, setSourceFilter] = useState("all");
  const [selected, setSelected] = useState("");
  const [content, setContent] = useState<RuleCategory>();
  const [draft, setDraft] = useState("");
  const [incoming, setIncoming] = useState<RuleCategory>();
  const drafts = useRef(
    new Map<string, Map<string, { category: RuleCategory; text: string }>>(),
  );
  const latest = useRef({ content, draft });
  latest.current = { content, draft };
  const [clearing, setClearing] = useState(false);
  const [loading, setLoading] = useState(false);
  const [showProgress, setShowProgress] = useState(false);
  const [error, setError] = useState("");
  const busy = clearing || !!updates.active;
  const [workspaceSize, setWorkspaceSize] = useState({ width: 0, height: 0 });
  const wide =
    !workspaceSize.width ||
    (workspaceSize.width >= 1020 && workspaceSize.height >= 330);
  const stacked = workspaceSize.width > 0 && workspaceSize.width < 510;
  const layoutIsWide = useRef(true);
  const [settingsOverride, setSettingsOverride] = useState<boolean>();
  const settingsOpen = settingsOverride ?? wide;
  const settingsID = useId();
  const categoryID = useId();
  const [workspace, setWorkspace] = useState<HTMLDivElement | null>(null);
  const [resizing, setResizing] = useState(false);
  const [categoryPreference, setCategoryPreference] = useState<number>();
  const size = workspaceSize.width || 1020;
  const settingsWidth = Math.max(330, Math.min(372, size * 0.28));
  const available = size - (wide && settingsOpen ? settingsWidth : 0) - 14;
  const minCategoryWidth = 144;
  const maxCategoryWidth = Math.max(
    minCategoryWidth,
    Math.floor(Math.min(400, available * 0.48, available - 320)),
  );
  const categoryWidth = Math.max(
    minCategoryWidth,
    Math.min(
      maxCategoryWidth,
      categoryPreference ?? Math.min(244, Math.round(size * 0.19)),
    ),
  );
  const settingsToggle = useRef<HTMLButtonElement>(null);
  const [confirmClear, setConfirmClear] = useState(false);
  const [clearError, setClearError] = useState("");
  const [details, setDetails] = useState("");
  const [detailsOpen, setDetailsOpen] = useState(false);
  function showDetails(kind: "license" | "warnings") {
    setDetails(kind);
    setDetailsOpen(true);
  }
  const [limit, setLimit] = useState(100);
  const editor = useRef<HTMLTextAreaElement>(null);
  function updateDraft(text: string) {
    if (!content) return;
    const versions = drafts.current.get(content.id) ?? new Map();
    if (text === (content.raw || "")) {
      versions.delete(content.version);
    } else {
      versions.set(content.version, { category: content, text });
    }
    if (versions.size) drafts.current.set(content.id, versions);
    else drafts.current.delete(content.id);
    setDraft(text);
  }
  useLayoutEffect(() => {
    if (!workspace) return;
    const resize = () => {
      const { clientWidth, clientHeight } = workspace;
      if (!clientWidth || !clientHeight) return;
      setWorkspaceSize((size) =>
        size.width === clientWidth && size.height === clientHeight
          ? size
          : { width: clientWidth, height: clientHeight },
      );
      const isWide = clientWidth >= 1020 && clientHeight >= 330;
      if (isWide === layoutIsWide.current) return;
      if (
        !isWide &&
        document.getElementById(settingsID)?.contains(document.activeElement)
      )
        settingsToggle.current?.focus({ preventScroll: true });
      layoutIsWide.current = isWide;
      setResizing(false);
      setSettingsOverride(undefined);
    };
    resize();
    const observer =
      typeof ResizeObserver === "undefined"
        ? undefined
        : new ResizeObserver(resize);
    observer?.observe(workspace);
    window.addEventListener("resize", resize);
    return () => {
      observer?.disconnect();
      window.removeEventListener("resize", resize);
    };
  }, [workspace, settingsID, p.zoom]);
  const selectedVersion = sources.find(
    (s) => s.id === selected.split(":")[0],
  )?.version;
  useEffect(() => {
    if (clearing) return;
    const controller = new AbortController();
    let catalog = "";
    let pending = false;
    async function reload() {
      if (pending) return;
      pending = true;
      try {
        const request = { signal: controller.signal };
        const s =
          inFlightSources ??
          (await api<RuleSource[]>(
            "/rules/sources",
            "GET",
            undefined,
            request,
          ));
        if (controller.signal.aborted) return;
        if (!inFlightSources) setSources(s);
        const key = ruleCatalogKey(s);
        if (key === catalog) return;
        const c = await api<RuleCategory[]>(
          "/rules/categories?q=" + encodeURIComponent(query.trim()),
          "GET",
          undefined,
          request,
        );
        if (controller.signal.aborted) return;
        catalog = key;
        setCategories(c);
      } catch (e) {
        if (!controller.signal.aborted) setError(errorMessage(e));
      } finally {
        pending = false;
      }
    }
    const timer = setTimeout(() => void reload(), 180);
    const interval = setInterval(() => void reload(), 3000);
    return () => {
      controller.abort();
      clearTimeout(timer);
      clearInterval(interval);
    };
  }, [query, revision, inFlightSources, setSources, clearing]);
  useEffect(() => {
    if (!loading) return;
    const timer = setTimeout(() => setShowProgress(true), 220);
    return () => {
      clearTimeout(timer);
      setShowProgress(false);
    };
  }, [loading]);
  useEffect(() => {
    if (!selected) {
      setLoading(false);
      return;
    }
    let cancelled = false;
    setLoading(true);
    setError("");
    // Leave the current reader in place until its replacement is ready.
    if (latest.current.content?.id !== selected) setIncoming(undefined);
    async function open() {
      try {
        let c: RuleCategory;
        try {
          c = await api<RuleCategory>(
            "/rules/content?id=" + encodeURIComponent(selected),
          );
        } catch (e) {
          if (!(e instanceof Error) || !("status" in e) || e.status !== 409)
            throw e;
          await api(
            "/rules/load",
            "POST",
            { id: selected },
            { timeoutMs: 95_000 },
          );
          c = await api<RuleCategory>(
            "/rules/content?id=" + encodeURIComponent(selected),
          );
        }
        if (!cancelled) {
          const previous = latest.current;
          if (
            previous.content?.id === c.id &&
            previous.draft !== (previous.content.raw || "")
          ) {
            if (
              c.version !== previous.content.version ||
              c.raw !== previous.content.raw
            )
              setIncoming(c);
          } else {
            const versions = drafts.current.get(c.id);
            const saved =
              versions?.get(c.version) ??
              Array.from(versions?.values() ?? []).at(-1);
            const changed =
              saved &&
              (saved.category.version !== c.version ||
                saved.category.raw !== c.raw);
            setContent(changed ? saved.category : c);
            setDraft(saved?.text ?? c.raw ?? "");
            setIncoming(changed ? c : undefined);
          }
        }
      } catch (e) {
        if (!cancelled) {
          setError(errorMessage(e));
          if (latest.current.content?.id !== selected) {
            setContent(undefined);
            setDraft("");
          }
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    }
    void open();
    return () => {
      cancelled = true;
    };
  }, [selected, selectedVersion]);
  async function clearLibrary() {
    setClearing(true);
    setClearError("");
    try {
      await api("/rules/cache", "DELETE");
      updates.clearErrors();
      setSources([]);
      setCategories([]);
      setSelected("");
      setContent(undefined);
      setDraft("");
      drafts.current.clear();
      setIncoming(undefined);
      setLoading(false);
      setError("");
      setConfirmClear(false);
      p.notify(tr("已清理本地规则库"));
    } catch (e) {
      setClearError(errorMessage(e));
    } finally {
      setClearing(false);
    }
  }
  const list = categories.filter(
    (c) => sourceFilter === "all" || c.source === sourceFilter,
  );
  const source = sources.find((s) => s.id === content?.source);
  const sourceURL =
    source?.repository && content?.path
      ? source.repository +
        "/blob/" +
        content.version +
        "/" +
        content.path.split("/").map(encodeURIComponent).join("/")
      : "";
  return (
    <Dialog
      aria-labelledby="rule-library-title"
      slotProps={{ transition: { onExited: p.onExited } }}
      open={p.open ?? true}
      fullWidth
      maxWidth={false}
      onClose={p.onClose}
      className="library-dialog"
    >
      <DialogTitle id="rule-library-heading" className="dialog-heading">
        <span id="rule-library-title">{tr("开源规则库")}</span>
        <IconButton
          aria-label={tr("关闭规则库")}
          onClick={p.onClose}
          sx={{ ml: "auto" }}
        >
          <CloseRounded />
        </IconButton>
      </DialogTitle>
      <DialogContent dividers className="library-body">
        <Stack direction="row" className="library-toolbar">
          <TextField
            value={query}
            onChange={(e) => {
              setQuery(e.target.value);
              setLimit(100);
            }}
            placeholder={tr("搜索分类或规则域名")}
            slotProps={{ htmlInput: { "aria-label": tr("搜索规则分类") } }}
            className="library-query"
          />
          <TextField
            select
            value={sourceFilter}
            onChange={(e) => setSourceFilter(e.target.value)}
            slotProps={{
              select: {
                SelectDisplayProps: { "aria-label": tr("规则来源筛选") },
              },
            }}
            className="library-source-filter"
          >
            <MenuItem value="all">{tr("所有来源")}</MenuItem>
            {sources.map((s) => (
              <MenuItem key={s.id} value={s.id}>
                {s.id}
              </MenuItem>
            ))}
          </TextField>
        </Stack>
        {error && (
          <Alert
            severity="error"
            onClose={() => setError("")}
            sx={{ mx: 2, mb: 1 }}
          >
            {tipText(error)}
          </Alert>
        )}
        <Box
          className="library-workspace"
          ref={setWorkspace}
          data-wide={wide}
          data-stacked={stacked}
          data-resizing={resizing}
          data-settings-open={settingsOpen}
          style={
            {
              "--library-category-width": `${categoryWidth}px`,
              "--library-settings-width": `${settingsWidth}px`,
            } as CSSProperties
          }
        >
          <Box className="library-panes">
            <Box
              id={categoryID}
              className="category-list scroll-region"
              role="navigation"
              aria-label={tr("规则分类列表")}
              onKeyDown={(event) => moveListFocus(event, [".category-button"])}
              tabIndex={0}
              inert={!wide && settingsOpen}
              aria-hidden={!wide && settingsOpen}
              sx={{ borderColor: "divider" }}
            >
              <Typography
                variant="caption"
                color="text.secondary"
                sx={{ display: "block", p: 1 }}
              >
                {tr("{0} 个分类 · 搜索本地缓存", list.length)}
              </Typography>
              {list.slice(0, limit).map((c) => (
                <Button
                  key={c.id}
                  onClick={() => setSelected(c.id)}
                  aria-current={selected === c.id ? "true" : undefined}
                  className="category-button"
                  variant={selected === c.id ? "contained" : "text"}
                  sx={{
                    width: "100%",
                    justifyContent: "flex-start",
                    textAlign: "left",
                    px: 1.5,
                    py: 1,
                    borderRadius: 1,
                    color: selected === c.id ? undefined : "text.primary",
                  }}
                >
                  <Box sx={{ minWidth: 0 }}>
                    <Typography
                      variant="body2"
                      sx={{ overflowWrap: "anywhere", fontWeight: 650 }}
                    >
                      {c.name}
                    </Typography>
                    <Typography
                      variant="caption"
                      color={selected === c.id ? "inherit" : "text.secondary"}
                    >
                      {c.source} ·{" "}
                      {c.loaded
                        ? tr("{0} 条域名规则", c.rule_count)
                        : tr("未缓存")}
                    </Typography>
                  </Box>
                </Button>
              ))}
              {list.length > limit && (
                <Button fullWidth onClick={() => setLimit((v) => v + 100)}>
                  {tr("显示更多")}
                </Button>
              )}
              {!list.length && (
                <Box sx={{ px: 1, py: 2 }}>
                  <Typography color="text.secondary">
                    {updates.active && !updates.checking
                      ? tr("规则库正在下载，完成后即可搜索")
                      : sources.some((s) => s.category_count)
                        ? tr("没有匹配分类或域名")
                        : tr("尚未下载规则库")}
                  </Typography>
                  {!settingsOpen && !sources.some((s) => s.category_count) && (
                    <Button
                      size="small"
                      sx={{ mt: 1, px: 1 }}
                      aria-controls={settingsID}
                      onClick={() => {
                        setSettingsOverride(true);
                        settingsToggle.current?.focus({ preventScroll: true });
                      }}
                    >
                      {tr("展开规则库设置")}
                    </Button>
                  )}
                </Box>
              )}
            </Box>
            {!stacked && (wide || !settingsOpen) && (
              <RuleLibraryDivider
                controls={categoryID}
                width={categoryWidth}
                min={minCategoryWidth}
                max={maxCategoryWidth}
                setWidth={setCategoryPreference}
                setResizing={setResizing}
              />
            )}
            <Box
              className="rule-reader-toolbar"
              sx={{ borderColor: "divider", position: "relative" }}
            >
              {content && loading && showProgress && (
                <LinearProgress
                  aria-label={tr("正在加载规则原文")}
                  sx={{
                    position: "absolute",
                    insetInline: 0,
                    bottom: 0,
                    height: 2,
                  }}
                />
              )}
              <Box className="rule-reader-label">
                <Typography sx={{ fontWeight: 650 }}>
                  {content
                    ? content.name + (content.format === "yaml" ? ".yaml" : "")
                    : tr("规则原文")}
                </Typography>
                {content && (
                  <Typography variant="caption" color="text.secondary">
                    {content.source} · {content.version.slice(0, 8)}
                    {draft !== (content.raw || "") && tr(" · 有临时草稿")}
                  </Typography>
                )}
              </Box>
              {content && (wide || !settingsOpen) && (
                <Box className="rule-reader-actions" inert={loading}>
                  <SelectAllTextButton editorRef={editor} />
                  <Button
                    size="small"
                    startIcon={<ContentCopyRounded />}
                    onClick={() =>
                      void copy(draft)
                        .then(() => p.notify(tr("规则文本已复制")))
                        .catch((e) => p.notify(errorMessage(e)))
                    }
                  >
                    {tr("复制")}
                  </Button>
                </Box>
              )}
              <Button
                size="small"
                ref={settingsToggle}
                className="rule-settings-toggle"
                aria-expanded={settingsOpen}
                aria-controls={settingsID}
                onClick={() => setSettingsOverride(!settingsOpen)}
                endIcon={
                  settingsOpen ? (
                    <KeyboardDoubleArrowRightRounded />
                  ) : (
                    <SettingsRounded />
                  )
                }
              >
                {settingsOpen ? tr("收起规则库设置") : tr("展开规则库设置")}
              </Button>
            </Box>
            <Box
              className="rule-reader"
              aria-busy={loading}
              inert={
                (!wide && settingsOpen) || (loading && content?.id !== selected)
              }
              aria-hidden={!wide && settingsOpen}
            >
              {incoming && (
                <Alert
                  severity="info"
                  action={
                    <Button
                      onClick={() => {
                        if (content)
                          drafts.current
                            .get(content.id)
                            ?.delete(content.version);
                        setContent(incoming);
                        setDraft(incoming.raw || "");
                        setIncoming(undefined);
                      }}
                    >
                      {tr("采用新原文")}
                    </Button>
                  }
                >
                  {tr(
                    "规则已更新，临时编辑已保留。采用新原文会丢弃当前旧版草稿",
                  )}
                </Alert>
              )}
              {loading && !content ? (
                <Stack
                  sx={{
                    flex: 1,
                    alignItems: "center",
                    justifyContent: "center",
                    gap: 1,
                  }}
                >
                  <CircularProgress size={24} />
                  <Typography>{tr("正在读取原文…")}</Typography>
                </Stack>
              ) : content ? (
                <>
                  <NumberedTextEditor
                    key={content.id}
                    editorRef={editor}
                    label={tr("规则原文编辑区")}
                    value={draft}
                    onChange={updateDraft}
                  />
                  <Typography
                    variant="caption"
                    color="text.secondary"
                    sx={{ px: 1.5 }}
                  >
                    {tr(
                      "草稿在本窗口内保留，可切换分类后继续编辑。合并导出使用缓存原文",
                    )}
                  </Typography>
                  <Stack
                    direction="row"
                    sx={{
                      px: 1.5,
                      py: 0.8,
                      gap: 1.5,
                      alignItems: "center",
                      flexWrap: "wrap",
                      borderTop: 1,
                      borderColor: "divider",
                    }}
                  >
                    {sourceURL && (
                      <Link
                        href={sourceURL}
                        target="_blank"
                        rel="noreferrer"
                        variant="caption"
                      >
                        {tr("上游原文件")}
                      </Link>
                    )}
                    <Button size="small" onClick={() => showDetails("license")}>
                      {tr("许可证")}
                    </Button>
                    {!!content.warnings?.length && (
                      <Button
                        size="small"
                        onClick={() => showDetails("warnings")}
                      >
                        {tr("{0} 项转换提示", content.warnings.length)}
                      </Button>
                    )}
                    {draft !== content.raw ? (
                      <Button
                        size="small"
                        onClick={() => updateDraft(content.raw || "")}
                      >
                        {tr("恢复原文")}
                      </Button>
                    ) : null}
                  </Stack>
                </>
              ) : (
                <Stack
                  sx={{
                    flex: 1,
                    alignItems: "center",
                    justifyContent: "center",
                    px: 2,
                  }}
                >
                  <Typography color="text.secondary">
                    {tr("选择分类查看完整原文")}
                  </Typography>
                  <Typography
                    variant="caption"
                    color="text.secondary"
                    sx={{ mt: 1 }}
                  >
                    {tr("YAML 中的 IP、进程等规则也会原样保留")}
                  </Typography>
                </Stack>
              )}
            </Box>
          </Box>
          <Box
            className="library-settings-panel"
            inert={!settingsOpen}
            aria-hidden={!settingsOpen}
          >
            <RuleLibrarySettings
              id={settingsID}
              sources={sources}
              updates={updates}
              clearing={clearing}
              onClear={() => {
                setClearError("");
                setConfirmClear(true);
              }}
            />
          </Box>
        </Box>
      </DialogContent>
      <Dialog
        open={confirmClear}
        aria-labelledby="clear-library-title"
        aria-describedby="clear-library-description"
        onClose={() => {
          if (!busy) setConfirmClear(false);
        }}
        fullWidth
        maxWidth="xs"
      >
        <DialogTitle id="clear-library-title">{tr("清理规则库")}</DialogTitle>
        <DialogContent dividers>
          <Typography id="clear-library-description" variant="body2">
            {tr("此操作会移除本地已下载的规则和原文。需要时可重新下载")}
          </Typography>
          {clearError && (
            <Alert severity="error" sx={{ mt: 1 }}>
              {tipText(clearError)}
            </Alert>
          )}
        </DialogContent>
        <DialogActions>
          <Button
            autoFocus
            disabled={busy}
            onClick={() => setConfirmClear(false)}
          >
            {tr("取消")}
          </Button>
          <Button
            color="error"
            variant="contained"
            disabled={busy}
            onClick={() => void clearLibrary()}
          >
            {clearing ? tr("正在清理…") : tr("确认清理")}
          </Button>
        </DialogActions>
      </Dialog>
      <Dialog
        open={detailsOpen}
        onClose={() => setDetailsOpen(false)}
        slotProps={{
          transition: { onExited: () => !detailsOpen && setDetails("") },
        }}
        fullWidth
        maxWidth="md"
      >
        <DialogTitle>
          {details === "license" ? tr("上游许可证") : tr("域名规则转换提示")}
        </DialogTitle>
        <DialogContent dividers>
          <Box
            component="pre"
            sx={{ fontFamily: "var(--font-ui)", fontSize: "0.8125rem" }}
          >
            {details === "license"
              ? source?.license_text || tr("请更新来源以获取许可证")
              : tr("以下条目不参与规则转换，原文件中仍完整保留\n\n") +
                (content?.warnings?.map(tipText).join("\n") || "")}
          </Box>
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setDetailsOpen(false)}>{tr("关闭")}</Button>
        </DialogActions>
      </Dialog>
    </Dialog>
  );
}
