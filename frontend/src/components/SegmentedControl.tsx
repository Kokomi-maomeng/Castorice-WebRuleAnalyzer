import { tr } from "../i18n";
import { useEffect, useId, useRef, useState, type CSSProperties } from "react";
import { Box, Tooltip } from "@mui/material";
import ExpandMoreRounded from "@mui/icons-material/ExpandMoreRounded";
import { alpha } from "@mui/material/styles";

interface Option<T> {
  value: T;
  label: string;
  hint?: string;
  disabled?: boolean;
  disclosure?: {
    expanded: boolean;
    controls: string;
    toggle: (anchor: HTMLInputElement) => void;
  };
}

export default function SegmentedControl<T extends string>({
  label,
  value,
  options,
  onChange,
  className,
  disabled,
}: {
  label: string;
  value: T;
  options: readonly Option<T>[];
  onChange: (value: T) => void;
  className?: string;
  disabled?: boolean;
}) {
  const name = useId();
  const group = useRef<HTMLDivElement>(null);
  const [hint, setHint] = useState<{ value: T; pinned: boolean }>();
  const pinned = hint?.pinned;
  useEffect(() => {
    if (!pinned) return;
    function dismissOutside(event: Event) {
      if (
        event.target instanceof Node &&
        !group.current?.contains(event.target)
      )
        setHint(undefined);
    }
    function dismissOnEscape(event: KeyboardEvent) {
      if (event.key === "Escape") setHint(undefined);
    }
    // Keyboard and accessibility activation can move focus or click without a pointer event.
    document.addEventListener("pointerdown", dismissOutside, true);
    document.addEventListener("focusin", dismissOutside, true);
    document.addEventListener("click", dismissOutside, true);
    document.addEventListener("keydown", dismissOnEscape);
    return () => {
      document.removeEventListener("pointerdown", dismissOutside, true);
      document.removeEventListener("focusin", dismissOutside, true);
      document.removeEventListener("click", dismissOutside, true);
      document.removeEventListener("keydown", dismissOnEscape);
    };
  }, [pinned]);
  return (
    <Box
      ref={group}
      role="radiogroup"
      aria-label={label}
      className={
        className ? `segmented-control ${className}` : "segmented-control"
      }
      style={
        {
          "--segment-count": options.length,
          "--segment-index": options.findIndex(
            (option) => option.value === value,
          ),
        } as CSSProperties
      }
      sx={(theme) => ({
        borderColor: "divider",
        bgcolor: "action.hover",
        "--segment-active": alpha(
          theme.palette.primary.main,
          theme.palette.mode === "dark" ? 0.18 : 0.1,
        ),
        "--segment-color": theme.palette.primary.main,
        "--segment-hover": theme.palette.action.hover,
        "--segment-disabled": theme.palette.text.disabled,
      })}
    >
      {options.map((option) => {
        const label = (
          <label
            key={option.value}
            className="segmented-option"
            data-disabled={disabled || option.disabled || undefined}
            onClick={
              option.hint
                ? () => setHint({ value: option.value, pinned: true })
                : undefined
            }
          >
            <input
              type="radio"
              name={name}
              value={option.value}
              checked={option.value === value}
              disabled={disabled || option.disabled}
              aria-description={
                option.hint ??
                (option.disclosure &&
                  (option.disclosure.expanded
                    ? tr("再次点击或按空格收起选项")
                    : tr("选中后再次点击或按空格展开选项")))
              }
              aria-controls={option.disclosure?.controls}
              onClick={
                option.value === value && option.disclosure
                  ? (event) => option.disclosure?.toggle(event.currentTarget)
                  : undefined
              }
              onKeyDown={(event) => {
                if (
                  event.key === "Enter" &&
                  option.value === value &&
                  option.disclosure
                ) {
                  event.preventDefault();
                  option.disclosure.toggle(event.currentTarget);
                }
              }}
              onChange={() => onChange(option.value)}
            />
            <span
              className={option.disclosure ? "segment-disclosure" : undefined}
            >
              {option.label}
              {option.disclosure && (
                <ExpandMoreRounded
                  className="disclosure-arrow"
                  data-expanded={option.disclosure.expanded}
                  fontSize="small"
                />
              )}
            </span>
          </label>
        );
        return option.hint ? (
          <Tooltip
            key={option.value}
            title={<span>{option.hint}</span>}
            placement="bottom-start"
            enterDelay={350}
            describeChild
            disableInteractive
            disableTouchListener
            open={hint?.value === option.value}
            onOpen={() =>
              setHint((previous) =>
                previous?.value === option.value
                  ? previous
                  : { value: option.value, pinned: false },
              )
            }
            onClose={() =>
              setHint((previous) =>
                previous?.value === option.value && !previous.pinned
                  ? undefined
                  : previous,
              )
            }
          >
            {label}
          </Tooltip>
        ) : (
          label
        );
      })}
    </Box>
  );
}
