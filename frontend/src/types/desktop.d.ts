interface CastoriceDesktop {
  systemLanguage?: string;
  version: string;
  dataDir: string;
  exportDir: string;
}
interface Window {
  castoriceDesktop?: CastoriceDesktop;
  castoriceWindow?: {
    maximized: boolean;
    systemDark?: boolean;
    openDirectory?: (
      target: "data" | "exports",
    ) => Promise<"opened" | "copied" | "unavailable">;
    command: (
      action: "ready" | "move" | "minimize" | "toggle-maximize" | "close",
    ) => void;
  };
}
