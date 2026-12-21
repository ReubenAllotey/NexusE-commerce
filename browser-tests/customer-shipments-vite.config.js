import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import path from "node:path";
export default defineConfig({
  plugins: [react(), { name: "mock-customer-shipments", enforce: "pre", resolveId(source) {
    if (source.includes("shared/shipmentStorage")) return path.resolve("browser-tests/customerShipmentsMock.js");
    return null;
  } }],
  server: { host: "127.0.0.1", port: 4179 },
});
