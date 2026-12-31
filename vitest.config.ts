import { defineConfig } from "vitest/config";
import path from "node:path";

export default defineConfig({
  resolve: {
    alias: {
      "@": path.resolve(__dirname, "src"),
    },
  },
  test: {
    environment: "node",
    // Node 20 has a WebSocket client, but only behind this flag.
    poolOptions: {
      forks: {
        execArgv: typeof WebSocket === "undefined" ? ["--experimental-websocket"] : [],
      },
    },
    include: ["src/**/*.test.ts", "worker/**/*.test.ts"],
  },
});
