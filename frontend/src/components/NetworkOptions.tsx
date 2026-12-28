import { locale, tr } from "../i18n";
import { Box, MenuItem, TextField } from "@mui/material";
import { cardField } from "./SettingsField";
import type { ScanOptions } from "../types";

export default function NetworkOptions({
  options,
  onChange,
  cards = false,
}: {
  options: ScanOptions;
  onChange: (o: ScanOptions) => void;
  cards?: boolean;
}) {
  const field = cards ? cardField : undefined;
  const set = <K extends keyof ScanOptions>(key: K, value: ScanOptions[K]) =>
    onChange({ ...options, [key]: value });
  return (
    <Box
      className={cards ? "scan-grid scan-network" : undefined}
      sx={
        cards
          ? undefined
          : {
              display: "grid",
              gridTemplateColumns:
                "repeat(auto-fit,minmax(min(210px, 100%),1fr))",
              gap: 1.5,
            }
      }
    >
      <TextField
        {...field}
        select
        label={tr("DNS 解析")}
        slotProps={
          cards || locale() === "en"
            ? {
                ...field?.slotProps,
                select: {
                  renderValue: (value) =>
                    value === "secure"
                      ? tr("独立安全 DNS")
                      : value === "system"
                        ? tr("仅系统 DNS")
                        : tr("系统 + 回退"),
                },
              }
            : undefined
        }
        value={options.dns_mode || "auto"}
        onChange={(e) =>
          set("dns_mode", e.target.value as ScanOptions["dns_mode"])
        }
      >
        <MenuItem value="auto" sx={{ whiteSpace: "normal" }}>
          {tr("系统 + Fake-IP 安全回退")}
        </MenuItem>
        <MenuItem value="system">{tr("仅系统 DNS")}</MenuItem>
        <MenuItem value="secure">{tr("独立安全 DNS")}</MenuItem>
      </TextField>
      <TextField
        {...field}
        select
        label={tr("安全 DNS 服务")}
        slotProps={
          cards
            ? {
                ...field?.slotProps,
                select: {
                  renderValue: (value) =>
                    value === "google" ? "Google DNS" : "Cloudflare",
                },
              }
            : undefined
        }
        value={options.dns_provider || "cloudflare"}
        disabled={options.dns_mode === "system"}
        onChange={(e) =>
          set("dns_provider", e.target.value as ScanOptions["dns_provider"])
        }
      >
        <MenuItem value="cloudflare">Cloudflare</MenuItem>
        <MenuItem value="google">Google Public DNS</MenuItem>
      </TextField>
      <TextField
        {...field}
        label={tr("本机代理（可选）")}
        value={options.upstream_proxy || ""}
        placeholder={tr("http://127.0.0.1:端口")}
        onChange={(e) => set("upstream_proxy", e.target.value.trim())}
        sx={cards ? undefined : { gridColumn: "1 / -1" }}
      />
    </Box>
  );
}
