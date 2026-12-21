/// <reference types="vitest" />
import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";

// https://vitejs.dev/config/
export default defineConfig({
  plugins: [react(), tailwindcss()],

  resolve: {
    alias: {
      // Path alias used by the Kokonut UI components (@/lib/utils, …).
      "@": fileURLToPath(new URL("./src", import.meta.url)),
    },
  },

  // Vite options tailored for Tauri development.
  //
  // 1. prevent Vite from obscuring Rust errors
  clearScreen: false,
  // 2. Tauri expects a fixed port; fail if that port is not available
  server: {
    port: 5173,
    strictPort: true,
  },
  // 3. to make usage of `process.env.TAURI_ENV_*` variables possible
  envPrefix: ["VITE_", "TAURI_ENV_"],
  build: {
    // Tauri's webview supports the latest ES features on all targets.
    target: "es2022",
    // produce sourcemaps for debug builds
    sourcemap: !!process.env.TAURI_ENV_DEBUG,
  },

  test: {
    environment: "jsdom",
    setupFiles: ["./src/test-setup.ts"],
    include: ["src/**/*.{test,spec}.{ts,tsx}", "scripts/*.test.mjs"],
    globals: true,
    css: false,
  },
});
