import { tr } from "../i18n";
import { Tooltip } from "@mui/material";
import { Box, Button, Link, Stack, Typography } from "@mui/material";
import { DeleteOutlineRounded, BalanceRounded } from "@mui/icons-material";
import type { RuleSource } from "../types";
import { date } from "../utils/format";
import { sourceSummary, type RuleUpdates } from "../hooks/useRuleUpdates";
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
  clearing,
  onClear,
}: {
  id: string;
  sources: RuleSource[];
  updates: RuleUpdates;
  clearing: boolean;
  onClear: () => void;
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
        <DownloadMissing updates={updates} disabled={clearing} />
        <CheckSources updates={updates} disabled={clearing} />
        <Tooltip
          describeChild
          title={
            clearing ||
            updates.active ||
            !sources.some((s) => s.category_count > 0)
              ? ""
              : tr("清理规则库")
          }
        >
          <Button
            className="library-clear"
            color="error"
            size="small"
            aria-label={tr("清理规则库")}
            disabled={
              clearing ||
              !!updates.active ||
              !sources.some((s) => s.category_count > 0)
            }
            startIcon={<DeleteOutlineRounded />}
            onClick={onClear}
          >
            <span className="library-clear-text">{tr("清理规则库")}</span>
          </Button>
        </Tooltip>
      </Stack>
      {sources.map((source) => {
        const summary = sourceSummary(source);
        const license =
          source.license_url || source.repository + "/blob/HEAD/LICENSE";
        return (
          <Stack
            className="library-source"
            key={source.id}
            sx={{ borderColor: "divider" }}
          >
            <Stack className="library-source-heading" direction="row">
              <Typography
                variant="subtitle2"
                sx={{ fontWeight: 650, minWidth: 0 }}
              >
                {source.name}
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
                <Typography variant="caption">
                  {source.loaded_count ?? 0} /{" "}
                  {tr("{0} 分类", source.category_count ?? 0)}
                  {summary && " · " + summary}
                </Typography>
                <Typography variant="caption">
                  {tr("检查于 ")}
                  {source.checked_at ? date(source.checked_at) : "—"}
                </Typography>
                <Typography variant="caption">
                  {tr("更新于 ")}
                  {source.updated_at ? date(source.updated_at) : "—"}
                  {source.version && " · " + source.version.slice(0, 8)}
                </Typography>
              </Stack>
              <SourceButton
                source={source}
                updates={updates}
                disabled={clearing}
              />
            </Stack>
          </Stack>
        );
      })}
    </Box>
  );
}
