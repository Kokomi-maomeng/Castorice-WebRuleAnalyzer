import { tr } from "../i18n";
import {
  useDeferredValue,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
} from "react";
import {
  Box,
  Button,
  ButtonBase,
  Checkbox,
  Chip,
  Divider,
  IconButton,
  MenuItem,
  Paper,
  Stack,
  TextField,
  Tooltip,
  Typography,
} from "@mui/material";
import {
  ArrowUpwardRounded,
  CloseRounded,
  ContentCopyRounded,
  DownloadRounded,
  SearchRounded,
  SwapVertRounded,
  TravelExploreRounded,
} from "@mui/icons-material";
import type { DomainRecord, ScanTask } from "../types";
import { copy } from "../services/api";
import useRangeSelection from "../hooks/useRangeSelection";
import { date, isExportable, time } from "../utils/format";
import { moveListFocus, selectAllInList } from "../utils/selection";
import WorkspaceEmpty from "./WorkspaceEmpty";
import "../styles/domains.css";

const sortLabels = {
  get name() {
    return tr("字母顺序");
  },
  get count() {
    return tr("请求次数");
  },
  get time() {
    return tr("发现时间");
  },
};
type Sort = keyof typeof sortLabels;
const directions = ["default", "ascending", "descending"] as const;

interface Props {
  domains: DomainRecord[];
  task?: Pick<ScanTask, "domain_count">;
  syncingResults?: boolean;
  excluded: Set<string>;
  onSelect: (hosts: readonly string[], selected: boolean) => void;
  onExport: () => void;
  onRequests: (host: string) => void;
  notify: (s: string) => void;
}
export default function DomainPanel(p: Props) {
  const [query, setQuery] = useState("");
  const [searchOpen, setSearchOpen] = useState(false);
  const [sort, setSort] = useState<Sort>("name");
  const [directionIndex, setDirectionIndex] = useState(0);
  const [limit, setLimit] = useState(100);
  const rowID = useId();
  const searchButton = useRef<HTMLButtonElement>(null);
  const searchInput = useRef<HTMLInputElement>(null);
  const filter = useDeferredValue(query.trim().toLowerCase());
  const direction = directions[directionIndex];
  const descending =
    direction === "descending" || (direction === "default" && sort === "count");
  const sorted = useMemo(
    () =>
      [...p.domains].sort((a, b) => {
        const order =
          sort === "count"
            ? a.request_count - b.request_count
            : sort === "time"
              ? Date.parse(a.first_seen) - Date.parse(b.first_seen)
              : a.hostname.localeCompare(b.hostname);
        return (
          (descending ? -order : order) || a.hostname.localeCompare(b.hostname)
        );
      }),
    [p.domains, sort, descending],
  );
  const list = useMemo(
    () => sorted.filter((d) => d.hostname.includes(filter)),
    [sorted, filter],
  );
  const selectableHosts = useMemo(
    () => p.domains.filter(isExportable).map((d) => d.hostname),
    [p.domains],
  );
  const selectableInView = useMemo(
    () => list.filter(isExportable).map((d) => d.hostname),
    [list],
  );
  const selectedCount = selectableHosts.filter(
    (host) => !p.excluded.has(host),
  ).length;
  const returnedDomainCount = useMemo(
    () => p.domains.filter((d) => d.kind === "domain").length,
    [p.domains],
  );
  const domainCount = Math.max(p.task?.domain_count ?? 0, returnedDomainCount);
  const visibleSelected = selectableInView.filter(
    (host) => !p.excluded.has(host),
  ).length;
  const allSelected =
    visibleSelected > 0 && visibleSelected === selectableInView.length;
  const select = useRangeSelection({
    keys: selectableInView,
    isSelected: (host) => !p.excluded.has(host),
    onSelect: p.onSelect,
  });
  useEffect(() => {
    if (searchOpen) searchInput.current?.focus({ preventScroll: true });
  }, [searchOpen]);

  function closeSearch() {
    setSearchOpen(false);
    setQuery("");
    setLimit(100);
    searchButton.current?.focus();
  }
  return (
    <Paper
      component="section"
      className="domain-panel"
      onKeyDown={(event) =>
        selectAllInList(event, () => p.onSelect(selectableInView, true))
      }
      sx={{
        border: 1,
        borderColor: "divider",
        display: "flex",
        flexDirection: "column",
        minHeight: 0,
        overflow: "hidden",
      }}
    >
      <Box
        className="domain-heading panel-heading"
        data-search-open={searchOpen}
      >
        <Typography variant="h6">{tr("观察到的域名")}</Typography>
        <Box className="domain-search" data-open={searchOpen}>
          <Box className="domain-search-field" aria-hidden={!searchOpen}>
            <TextField
              id="domain-search"
              inputRef={searchInput}
              size="small"
              placeholder={tr("搜索域名")}
              value={query}
              disabled={!searchOpen}
              onChange={(e) => {
                setQuery(e.target.value);
                setLimit(100);
              }}
              onKeyDown={(e) => {
                if (e.key === "Escape") {
                  e.stopPropagation();
                  closeSearch();
                }
              }}
              fullWidth
              slotProps={{ htmlInput: { "aria-label": tr("搜索域名") } }}
            />
          </Box>
          <IconButton
            ref={searchButton}
            aria-label={searchOpen ? tr("关闭域名搜索") : tr("搜索域名")}
            aria-expanded={searchOpen}
            aria-controls="domain-search"
            onClick={() => (searchOpen ? closeSearch() : setSearchOpen(true))}
          >
            <SearchRounded className="domain-search-icon" />
            <CloseRounded className="domain-search-close" />
          </IconButton>
        </Box>
      </Box>
      <Divider />
      <Box className="domain-toolbar">
        <Checkbox
          className="domain-toolbar-select domain-row-action"
          checked={allSelected}
          indeterminate={visibleSelected > 0 && !allSelected}
          disabled={!selectableInView.length}
          onChange={() => p.onSelect(selectableInView, !allSelected)}
          slotProps={{
            input: {
              "aria-label": filter ? tr("全选当前筛选域名") : tr("全选域名"),
              "aria-checked":
                visibleSelected > 0 && !allSelected ? "mixed" : allSelected,
            },
          }}
        />
        <Box className="domain-toolbar-controls">
          <TextField
            select
            size="small"
            className="domain-sort"
            value={sort}
            onChange={(e) => {
              setSort(e.target.value as Sort);
              setLimit(100);
            }}
            slotProps={{
              select: { SelectDisplayProps: { "aria-label": tr("域名排序") } },
            }}
          >
            {Object.entries(sortLabels).map(([value, label]) => (
              <MenuItem key={value} value={value}>
                {label}
              </MenuItem>
            ))}
          </TextField>
          <Tooltip
            describeChild
            title={tr(
              "排序方向：{0}",
              [tr("默认"), tr("升序"), tr("降序")][directionIndex],
            )}
          >
            <IconButton
              className="domain-direction domain-row-action"
              aria-label={tr("切换域名排序方向")}
              data-direction={direction}
              onClick={() => {
                setDirectionIndex((index) => (index + 1) % directions.length);
                setLimit(100);
              }}
            >
              <SwapVertRounded className="domain-direction-default" />
              <ArrowUpwardRounded className="domain-direction-arrow" />
            </IconButton>
          </Tooltip>
          <Tooltip describeChild title={tr("已选域名 / 扫描域名")}>
            <Typography
              className="domain-count"
              variant="caption"
              component="span"
              color="text.secondary"
            >
              {selectedCount} / {domainCount}
            </Typography>
          </Tooltip>
        </Box>
      </Box>
      {filter && (
        <Typography
          className="domain-filter-count"
          variant="caption"
          color="text.secondary"
        >
          {tr("筛选中已选 ")}
          {visibleSelected} / {selectableInView.length}
        </Typography>
      )}
      <Divider />
      <Box
        className="domain-results scroll-region"
        role="region"
        aria-label={tr("观察到的域名列表")}
        onKeyDown={(event) =>
          moveListFocus(event, [
            ".domain-request",
            ".domain-select input:not(:disabled)",
            ".domain-copy",
          ])
        }
        tabIndex={0}
      >
        {list.length === 0 ? (
          <WorkspaceEmpty icon={<TravelExploreRounded />}>
            {filter ? tr("没有匹配的域名") : tr("等待首次发现")}
          </WorkspaceEmpty>
        ) : (
          list.slice(0, limit).map((d) => {
            const exportable = isExportable(d);
            return (
              <Box
                key={d.hostname}
                className="domain-row"
                data-selected={
                  exportable ? !p.excluded.has(d.hostname) : undefined
                }
                sx={{
                  borderBottom: 1,
                  borderColor: "divider",
                  "&:hover, &:focus-within": { bgcolor: "action.hover" },
                }}
              >
                <Box className="domain-entry">
                  <ButtonBase
                    className="domain-request"
                    aria-describedby={`${rowID}-detail-${d.hostname}`}
                    onClick={(e) => {
                      e.currentTarget.focus({ preventScroll: true });
                      if (e.ctrlKey || e.metaKey || e.shiftKey) {
                        if (exportable) select(d.hostname, e.shiftKey);
                        return;
                      }
                      p.onRequests(d.hostname);
                    }}
                  >
                    <span className="domain-name">{d.hostname}</span>
                  </ButtonBase>
                  <span
                    className="domain-details"
                    id={`${rowID}-detail-${d.hostname}`}
                    aria-hidden="true"
                  >
                    <Stack
                      component="span"
                      direction="row"
                      sx={{ gap: 0.7, alignItems: "center", flexWrap: "wrap" }}
                    >
                      <Typography variant="caption" color="text.secondary">
                        {tr("{0} 次 · ", d.request_count)}
                        <time
                          dateTime={d.first_seen}
                          title={date(d.first_seen)}
                        >
                          {time(d.first_seen)}
                        </time>
                      </Typography>
                      {d.kind !== "domain" && (
                        <Chip
                          component="span"
                          size="small"
                          label={d.kind.toUpperCase()}
                        />
                      )}
                      {d.kind === "domain" && !exportable && (
                        <Chip
                          component="span"
                          size="small"
                          label={tr("非完整域名，无法导出")}
                        />
                      )}
                    </Stack>
                    <Typography variant="caption" color="text.secondary">
                      {d.resource_types.join(" · ")}
                    </Typography>
                  </span>
                </Box>
                <Box className="domain-select">
                  <Checkbox
                    className="domain-row-action"
                    checked={exportable && !p.excluded.has(d.hostname)}
                    disabled={!exportable}
                    onChange={(e) => {
                      e.currentTarget.focus({ preventScroll: true });
                      select(
                        d.hostname,
                        e.nativeEvent instanceof MouseEvent &&
                          e.nativeEvent.shiftKey,
                      );
                    }}
                    slotProps={{
                      input: { "aria-label": tr("选择 {0}", d.hostname) },
                    }}
                  />
                </Box>
                <Tooltip title={tr("复制域名")}>
                  <IconButton
                    className="domain-copy domain-row-action"
                    aria-label={tr("复制 {0}", d.hostname)}
                    onClick={() =>
                      void copy(d.hostname)
                        .then(() => p.notify(tr("域名已复制")))
                        .catch((e) => p.notify(String(e)))
                    }
                  >
                    <ContentCopyRounded />
                  </IconButton>
                </Tooltip>
              </Box>
            );
          })
        )}
        {list.length > limit && (
          <Button fullWidth onClick={() => setLimit((l) => l + 100)}>
            {tr("继续显示（剩余 {0} 条）", list.length - limit)}
          </Button>
        )}
      </Box>
      <Divider />
      <Box className="domain-footer" sx={{ bgcolor: "action.hover" }}>
        <Button
          variant="contained"
          fullWidth
          startIcon={<DownloadRounded />}
          disabled={!selectedCount || p.syncingResults}
          onClick={p.onExport}
        >
          {tr("预览与导出规则")}
        </Button>
      </Box>
    </Paper>
  );
}
