import { useId, type ReactNode } from "react";
import { ButtonBase, Collapse } from "@mui/material";
import { ExpandMoreRounded } from "@mui/icons-material";

interface Props {
  title: string;
  summary: string;
  icon: ReactNode;
  trailing?: ReactNode;
  expanded: boolean;
  onToggle: () => void;
  children: ReactNode;
  nested?: boolean;
}

export default function SettingsSection({
  title,
  summary,
  icon,
  trailing,
  expanded,
  onToggle,
  children,
  nested,
}: Props) {
  const id = useId();
  return (
    <section className="settings-section">
      <ButtonBase
        className="settings-toggle"
        aria-label={title}
        aria-describedby={id + "-summary"}
        aria-expanded={expanded}
        aria-controls={id}
        onClick={onToggle}
      >
        {icon}
        <span className="settings-caption">
          <strong>{title}</strong>
          <span id={id + "-summary"}>{summary}</span>
        </span>
        {trailing}
        <ExpandMoreRounded className="disclosure-arrow" />
      </ButtonBase>
      <Collapse id={id} in={expanded} inert={!expanded} aria-hidden={!expanded}>
        <div
          className={
            nested ? "settings-body settings-subsections" : "settings-body"
          }
        >
          {children}
        </div>
      </Collapse>
    </section>
  );
}
