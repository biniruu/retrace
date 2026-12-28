// Builds the files that the ingest Worker serves: `r.js`, and the recorder that
// it loads. The recorder's name holds a hash of its contents, so it can be
// cached for good. Run by apps/ingest/vite.config.ts.
import { readdirSync } from "node:fs";
import { build, type InlineConfig } from "vite";

const root = import.meta.dirname;
const shared: InlineConfig = { root, configFile: false, logLevel: "warn" };
const options = { target: "es2022", modulePreload: false } as const;

await build({
  ...shared,
  build: {
    ...options,
    emptyOutDir: true,
    rolldownOptions: {
      input: "src/recorder.ts",
      // The core imports it, so its export has to survive.
      preserveEntrySignatures: "strict",
      output: { format: "es", entryFileNames: "recorder-[hash].js", codeSplitting: false },
    },
  },
});
const recorder = readdirSync(`${root}/dist`).find((name) => /^recorder-.+\.js$/.test(name));
if (!recorder) throw new Error("The recorder was not built");

await build({
  ...shared,
  define: { RECORDER_FILE: JSON.stringify(recorder) },
  build: {
    ...options,
    emptyOutDir: false,
    // One plain script that adds no globals to the page. As a library, so that
    // Vite leaves import() alone; otherwise it adds a helper with page events.
    lib: { entry: "src/core.ts", formats: ["iife"], name: "unused", fileName: () => "r.js" },
  },
});
