import SvgIcon from "@mui/material/SvgIcon";

// Keep one SVG mounted so bulk selection and row clicks animate like direct clicks.
export const checkboxIcon = (
  <SvgIcon className="selection-icon">
    <rect
      x="3.5"
      y="3.5"
      width="17"
      height="17"
      rx="3"
      stroke="currentColor"
      strokeWidth="2"
    />
    <g
      fill="none"
      strokeWidth="2.25"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <path
        className="selection-tick"
        pathLength="1"
        d="m7 12 3.3 3.3L17 8.5"
      />
      <path className="selection-dash" pathLength="1" d="M7 12h10" />
    </g>
  </SvgIcon>
);
