import { defineConfig } from "vite";
import { fileURLToPath } from "node:url";
import { resolve, dirname } from "node:path";

const here = dirname(fileURLToPath(import.meta.url));

function fileProtocolPlugin() {
  return {
    name: "electron-file-protocol-html",
    transformIndexHtml(html) {
      return html
        .replace(/\s+crossorigin(?:="[^"]*")?/gi, "")
        .replace(/<script\s+type="module"/gi, "<script defer");
    },
  };
}

export default defineConfig({
  root: resolve(here, "ui"),
  base: "./",
  plugins: [fileProtocolPlugin()],
  build: {
    outDir: resolve(here, "dist"),
    emptyOutDir: true,
    cssCodeSplit: false,
    rollupOptions: {
      output: {
        format: "iife",
        inlineDynamicImports: true,
        entryFileNames: "assets/collector.js",
        assetFileNames: "assets/collector.[ext]",
      },
    },
  },
});
