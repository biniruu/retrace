import { defineConfig } from "vite";

// Builds `r.js`, which the ingest Worker serves from this folder's `dist`.
export default defineConfig({
  build: {
    target: "es2022",
    modulePreload: false,
    rolldownOptions: {
      input: "src/core.ts",
      // One plain script that adds no globals to the page.
      output: { format: "iife", entryFileNames: "r.js" },
    },
  },
});
