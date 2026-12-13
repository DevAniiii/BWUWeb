import { defineConfig } from "tsup";

/**
 * The shared packages are built to JavaScript rather than consumed as TypeScript
 * sources.
 *
 * This is not cosmetic. Next.js's Turbopack resolves a package's `exports` map and
 * expects a JavaScript entry; pointing `main` at a `.ts` file produced a build that
 * compiled under `tsc` and failed at bundle time with "the module has no exports at
 * all". Emitting declarations as well means a consumer gets the same types from the
 * built artefact that the source would have provided.
 */
export default defineConfig({
  entry: { index: "src/index.ts" },
  format: ["esm"],
  target: "es2022",
  platform: "neutral",
  outDir: "dist",
  clean: true,
  sourcemap: true,
  dts: true,
  splitting: false,
  treeshake: true,
});
