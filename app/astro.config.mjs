import { parseArgs } from "node:util";
import { defineConfig } from "astro/config";
import blueprint from "./vite.config.js";

// Astro needs the output directory before Vite resolves the catalogue mode.
const { values } = parseArgs({
  options: { mode: { type: "string" } },
  strict: false,
  allowPositionals: true,
});
const { build, server, define, plugins } = blueprint({ mode: values.mode });

export default defineConfig({
  outDir: build.outDir,
  server: { host: server.host, port: server.port },
  vite: { define, plugins, server: { strictPort: true } },
  devToolbar: { enabled: false },
});
