import type { ReactNode } from "react";
import { Box, Typography } from "@mui/material";

export default function WorkspaceEmpty({
  icon,
  children,
}: {
  icon: ReactNode;
  children: string;
}) {
  return (
    <Box className="workspace-empty" sx={{ color: "text.secondary" }}>
      <Box
        className="workspace-empty-icon"
        sx={{ bgcolor: "action.hover", color: "primary.main" }}
      >
        {icon}
      </Box>
      <Typography sx={{ fontWeight: 600 }}>{children}</Typography>
    </Box>
  );
}
