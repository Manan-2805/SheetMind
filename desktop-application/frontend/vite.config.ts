import path from "node:path";
import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

export default defineConfig({
  base: "./",
  plugins: [react(), tailwindcss()],

  resolve: {
    alias: {
      "@materials": path.resolve(__dirname, "../../ui-materials"),
      "@": path.resolve(__dirname, "./src"),
    },
  },
  server: {
    fs: { allow: [__dirname, path.resolve(__dirname, "../../ui-materials")] },
  },
  optimizeDeps: {
    include: ["@univerjs/presets", "@univerjs/preset-sheets-core"],
  },
});
