import { defineConfig } from "tsup";

/**
 * The API is bundled rather than compiled file-by-file.
 *
 * `@ams/contracts` and `@ams/domain` ship TypeScript sources (no build step), so
 * they must be inlined into the artefact — hence `noExternal`. Everything else
 * stays external and is resolved from `node_modules` at runtime, which keeps the
 * bundle small and avoids duplicating native modules such as `@node-rs/argon2`.
 */
export default defineConfig({
  entry: { main: "src/main.ts" },
  format: ["esm"],
  target: "node22",
  platform: "node",
  outDir: "dist",
  clean: true,
  sourcemap: true,
  splitting: false,
  treeshake: true,
  noExternal: [/^@ams\//],
  external: ["@node-rs/argon2"],
  banner: {
    js: [
      "import { createRequire as __amsCreateRequire } from 'node:module';",
      "const require = __amsCreateRequire(import.meta.url);",
    ].join("\n"),
  },
});
