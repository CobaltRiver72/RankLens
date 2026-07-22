import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import path from "node:path";
import { vaultPlugin } from "./vite-vault";

export default defineConfig({
  plugins: [react(), vaultPlugin()],
  resolve: {
    alias: {
      "@": path.resolve(__dirname, "./src"),
    },
  },
  worker: {
    format: "es",
  },
});
