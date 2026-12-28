import { tr } from "../i18n";
import { IntegerCard, validInteger } from "./SettingsField";
import type { ScanOptions } from "../types";

const fields = [
  {
    key: "max_seconds",
    get label() {
      return tr("总时长 / 秒");
    },
    min: 1,
    max: 3600,
  },
  {
    key: "navigation_seconds",
    get label() {
      return tr("导航超时 / 秒");
    },
    min: 1,
    max: 120,
  },
  {
    key: "observe_seconds",
    get label() {
      return tr("每页最长观察 / 秒");
    },
    min: 1,
    max: 300,
    modes: ["quick", "explore"],
  },
  {
    key: "quiet_millis",
    get label() {
      return tr("静默等待 / 毫秒");
    },
    min: 100,
    max: 30000,
    modes: ["quick", "explore"],
  },
  {
    key: "max_pages",
    get label() {
      return tr("最多页面");
    },
    min: 1,
    max: 200,
    modes: ["explore", "interactive"],
  },
  {
    key: "max_depth",
    get label() {
      return tr("探索深度");
    },
    min: 0,
    max: 8,
    modes: ["explore"],
  },
  {
    key: "interval_millis",
    get label() {
      return tr("页面间隔 / 毫秒");
    },
    min: 0,
    max: 30000,
    modes: ["explore"],
  },
] as const;

export function invalidScanField(options: ScanOptions) {
  return fields.find(
    ({ key, min, max }) => !validInteger(options[key], min, max),
  )?.label;
}

export default function ScanNumberFields({
  options,
  change,
  disabled,
}: {
  options: ScanOptions;
  change: (options: ScanOptions) => void;
  disabled?: boolean;
}) {
  return fields.map((field) => {
    const { key, min, max, label } = field;
    const value = options[key];
    const error = !validInteger(value, min, max);
    if (
      !error &&
      "modes" in field &&
      !field.modes.some((mode) => mode === options.mode)
    )
      return null;
    return (
      <IntegerCard
        key={key}
        name={key}
        label={label}
        min={min}
        max={max}
        value={value}
        disabled={disabled}
        onChange={(next) => change({ ...options, [key]: next })}
      />
    );
  });
}
