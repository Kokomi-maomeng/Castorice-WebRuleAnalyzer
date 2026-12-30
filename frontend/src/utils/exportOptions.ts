import type { ExportFormat, ExportJob } from "../types";

export const exportFormats: Record<ExportFormat, string> = {
  clash: "Clash / Mihomo YAML",
  provider: "Mihomo Rule Provider",
  singbox: "sing-box Source Rule Set v3",
};

export interface ExportPreferences {
  settingsOpen: boolean;
  mode: ExportJob["mode"];
  suffix: boolean;
}

export const defaultExportPreferences: ExportPreferences = {
  settingsOpen: true,
  mode: "observed",
  suffix: false,
};
