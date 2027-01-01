import { TextField } from "@mui/material";
import { useId } from "react";

export const cardField = {
  variant: "filled",
  className: "settings-field",
  slotProps: {
    inputLabel: { shrink: true },
    input: { disableUnderline: true },
  },
} as const;

export function validInteger(value: number, min: number, max: number) {
  return Number.isInteger(value) && value >= min && value <= max;
}

export function IntegerCard({
  name,
  label,
  hint,
  min,
  max,
  value,
  disabled,
  onChange,
}: {
  name: string;
  label: string;
  hint?: string;
  min: number;
  max: number;
  value: number;
  disabled?: boolean;
  onChange: (value: number) => void;
}) {
  const range = useId();
  const hintId = useId();
  return (
    <TextField
      {...cardField}
      name={name}
      label={
        hint ? (
          <>
            {label}
            <span id={hintId} className="defaults-hint" aria-hidden="true">
              {hint}
            </span>
          </>
        ) : (
          label
        )
      }
      type="text"
      autoComplete="off"
      value={Number.isFinite(value) ? value : ""}
      error={!validInteger(value, min, max)}
      disabled={disabled}
      onChange={(e) => {
        const next = e.target.value;
        if (!next) onChange(NaN);
        else if (/^\d+$/.test(next) && Number.isSafeInteger(Number(next)))
          onChange(Number(next));
      }}
      slotProps={{
        ...cardField.slotProps,
        htmlInput: {
          inputMode: "numeric",
          pattern: "[0-9]*",
          "aria-describedby": hint ? range + " " + hintId : range,
        },
        input: {
          ...cardField.slotProps.input,
          endAdornment: (
            <span id={range} className="scan-range">
              {min}–{max}
            </span>
          ),
        },
      }}
    />
  );
}
