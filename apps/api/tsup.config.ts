import { defineConfig } from "tsup";

export default defineConfig({
  /**
   * Two entry points.
   *
   * `main` is the long-running process used by Render, Railway or a local shell. `serverless`
   * is the same application packaged for a function runtime, where the platform owns the
   * socket and no process outlives the request.
   */
  entry: { main: "src/main.ts", serverless: "src/serverless.ts" },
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
