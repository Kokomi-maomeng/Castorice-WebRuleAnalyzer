import { tr } from "../i18n";
import OverflowTooltip from "./OverflowTooltip";
import {
  Box,
  Button,
  ButtonBase,
  Link,
  Stack,
  Typography,
} from "@mui/material";
import {
  CheckCircleRounded,
  DeleteOutlineRounded,
  BalanceRounded,
} from "@mui/icons-material";
import { alpha } from "@mui/material/styles";
import type { RuleSource } from "../types";
import { date } from "../utils/format";
import {
  isDownloaded,
  sourceSummary,
  type RuleUpdates,
} from "../hooks/useRuleUpdates";
import {
  CheckSources,
  DownloadMissing,
  SourceButton,
  SourceProblem,
  SourceProgress,
} from "./RuleSourceControls";

export default function RuleLibrarySettings({
  id,
  sources,
  updates,
  onClear,
  selected,
  toggle,
}: {
  id: string;
  sources: RuleSource[];
  updates: RuleUpdates;
  onClear: (id?: string) => void;
  selected: string[];
  toggle: (id: string) => void;
}) {
  return (
    <Box
      component="aside"
      id={id}
      className="library-settings scroll-region"
      tabIndex={0}
      aria-labelledby={id + "-title"}
      sx={{ borderColor: "divider", bgcolor: "background.paper" }}
    >
      <Stack
        direction="row"
        className="library-settings-header"
        sx={{ bgcolor: "background.paper" }}
      >
        <SourceProgress updates={updates} />
        <Typography
          variant="subtitle1"
          id={id + "-title"}
          sx={{ fontWeight: 650, mr: "auto" }}
        >
          {tr("规则库设置")}
        </Typography>
        <DownloadMissing reserve updates={updates} />
        <CheckSources updates={updates} />
        <OverflowTooltip
          selector=".library-clear-text"
          title={
            updates.active || !sources.some((s) => s.category_count > 0)
              ? ""
              : tr("清除所有规则库")
          }
        >
          <Button
            className="library-clear"
            color="error"
            size="small"
            aria-label={tr("清除所有规则库")}
            disabled={
              !!updates.active || !sources.some((s) => s.category_count > 0)
            }
            startIcon={<DeleteOutlineRounded />}
            onClick={() => onClear()}
          >
            <span className="library-clear-text">{tr("清除所有规则库")}</span>
          </Button>
        </OverflowTooltip>
      </Stack>
      {sources.map((source) => {
        const summary = sourceSummary(source);
        const downloaded = isDownloaded(source);
        const chosen = selected.includes(source.id);
        const heading = (
          <>
            <span className="library-source-title">{source.name}</span>
            <CheckCircleRounded
              color="primary"
              className="library-source-check"
            />
          </>
        );
        const license =
          source.license_url || source.repository + "/blob/HEAD/LICENSE";
        return (
          <Stack
            className="library-source"
            key={source.id}
            data-selectable={downloaded}
            data-selected={chosen}
            onClick={
              downloaded
                ? (event) => {
                    if (!(event.target as Element).closest("button, a"))
                      toggle(source.id);
                  }
                : undefined
            }
            sx={(theme) => ({
              borderColor: chosen ? "primary.main" : "divider",
              bgcolor: chosen
                ? alpha(
                    theme.palette.primary.main,
                    theme.palette.action.selectedOpacity,
                  )
                : undefined,
              "&[data-selectable=true]:hover": {
                borderColor: "primary.main",
                bgcolor: alpha(
                  theme.palette.primary.main,
                  chosen ? 0.15 : 0.06,
                ),
              },
            })}
          >
            <Stack className="library-source-heading" direction="row">
              <Typography
                variant="subtitle2"
                sx={{ display: "flex", flex: 1, fontWeight: 650, minWidth: 0 }}
              >
                <OverflowTooltip
                  selector=".library-source-title"
                  title={source.name}
                >
                  {downloaded ? (
                    <ButtonBase
                      className="library-source-select"
                      aria-pressed={chosen}
                      aria-label={tr("筛选 {0}", source.id)}
                      onClick={() => toggle(source.id)}
                    >
                      {heading}
                    </ButtonBase>
                  ) : (
                    <span className="library-source-select">{heading}</span>
                  )}
                </OverflowTooltip>
              </Typography>
              <SourceProblem source={source} updates={updates} />
              <Link
                href={license}
                target="_blank"
                rel="noreferrer"
                variant="caption"
                className="library-license"
                underline="hover"
              >
                <BalanceRounded sx={{ fontSize: 16 }} />
                {source.license}
              </Link>
            </Stack>
            <Stack direction="row" sx={{ alignItems: "center", gap: 0.75 }}>
              <Stack
                sx={{
                  flex: 1,
                  minWidth: 0,
                  gap: 0.25,
                  color: "text.secondary",
                  fontVariantNumeric: "tabular-nums",
                }}
              >
                {[
                  String(source.loaded_count ?? 0) +
                    " / " +
                    tr("{0} 分类", source.category_count ?? 0) +
                    (summary ? " · " + summary : ""),
                  tr("检查于 ") +
                    (source.checked_at ? date(source.checked_at) : "—"),
                  tr("更新于 ") +
                    (source.updated_at ? date(source.updated_at) : "—") +
                    (source.version ? " · " + source.version.slice(0, 8) : ""),
                ].map((text, index) => (
                  <OverflowTooltip key={index} title={text}>
                    <Typography variant="caption" noWrap>
                      {text}
                    </Typography>
                  </OverflowTooltip>
                ))}
              </Stack>
              <Stack sx={{ gap: 0.75, flexShrink: 0 }}>
                <SourceButton source={source} updates={updates} />
                {source.category_count > 0 && (
                  <Button
                    size="small"
                    variant="outlined"
                    color="error"
                    disabled={!!updates.active}
                    aria-label={tr("删除 {0}", source.id)}
                    onClick={() => onClear(source.id)}
                  >
                    {tr("删除")}
                  </Button>
                )}
              </Stack>
            </Stack>
          </Stack>
        );
      })}
    </Box>
  );
}
