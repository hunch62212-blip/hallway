import { defineConfig } from "vitest/config";
import path from "node:path";

export default defineConfig({
  resolve: {
    alias: {
      "@": path.resolve(__dirname, "src"),
      "server-only": path.resolve(__dirname, "tests/server-only-stub.ts"),
    },
  },
  test: {
    include: ["tests/**/*.test.ts"], environment: "node",
    server: { deps: { external: [/node_modules\.nosync/] } }, // node_modules links to this folder (keeps iCloud out)
  },
});
