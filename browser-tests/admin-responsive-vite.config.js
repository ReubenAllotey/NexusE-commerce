import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import path from "node:path";

const root = path.resolve(process.cwd());
const mock = path.resolve(root, "browser-tests/adminResponsiveMock.js");

export default defineConfig({
  root,
  plugins: [react(), {
    name: "admin-responsive-mocks",
    enforce: "pre",
    resolveId(source) {
      if (source.includes("supabaseClient") || source.includes("flashySalesStorage") || source.includes("productData") || source.includes("adminAuthStorage")) return mock;
      return null;
    },
  }],
  server: { host: "127.0.0.1", port: 4177 },
});
