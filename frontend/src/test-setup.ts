import "@testing-library/jest-dom/vitest";
import { configure } from "@testing-library/react";

configure({ asyncUtilTimeout: 3000 });
Object.defineProperty(navigator, "language", {
  configurable: true,
  value: "zh-CN",
});
