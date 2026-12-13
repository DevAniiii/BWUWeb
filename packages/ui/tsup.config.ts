import { defineConfig } from "tsup";

/**
 * The UI package is built to JavaScript for the same reason the contracts package is:
 * Next.js's bundler expects a package's `exports` map to resolve to JavaScript, and a
 * `.ts` entry produced "the module has no exports at all" at bundle time.
 *
 * Every runtime dependency is marked external. Bundling React or a Radix primitive into
 * this package would ship a second copy in the client bundle and break context (a dialog
 * rendered by one copy of Radix cannot see a provider from another). Only the package's
 * own modules are bundled.
 */
export default defineConfig({
  entry: { index: "src/index.ts" },
  format: ["esm"],
  target: "es2022",
  platform: "browser",
  outDir: "dist",
  clean: true,
  sourcemap: true,
  dts: true,
  splitting: false,
  treeshake: true,
  // The automatic runtime is what React 19 and every consumer expect; the classic
  // transform emits `React.createElement` and requires React in scope at runtime.
  esbuildOptions(options) {
    options.jsx = "automatic";
  },
  /**
   * The whole package is a client module: its primitives use React hooks (Radix
   * primitives, `useId`, `useSyncExternalStore` in the table layer), so a Server
   * Component that imports one must receive a client reference rather than the module
   * body. Emitting the directive once here is what makes `import { Skeleton } from
   * "@ams/ui"` legal from a Server Component — without it the build fails with an
   * "Ecmascript file had an error" at the `react` import.
   */
  banner: { js: '"use client";' },
  external: [
    "react",
    "react-dom",
    "react/jsx-runtime",
    /^@radix-ui\//,
    "@ams/contracts",
    "class-variance-authority",
    "clsx",
    "tailwind-merge",
    "lucide-react",
    "@tanstack/react-table",
  ],
});
