import { defineConfig } from "tsup";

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
  esbuildOptions(options) {
    options.jsx = "automatic";
  },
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
