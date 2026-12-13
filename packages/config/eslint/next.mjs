// @ts-check
import nextPlugin from "@next/eslint-plugin-next";
import reactHooks from "eslint-plugin-react-hooks";
import globals from "globals";
import tseslint from "typescript-eslint";
import { baseConfig } from "./base.mjs";

/**
 * Picks the first available flat-config preset from a plugin. Plugin majors have
 * moved these presets around (`flatConfig` → `configs.flat` → `configs`), so we
 * resolve defensively rather than pinning to one internal shape.
 */
function pickPreset(plugin, paths) {
  for (const path of paths) {
    const value = path.split(".").reduce((acc, key) => (acc == null ? acc : acc[key]), plugin);
    if (value && typeof value === "object") return value;
  }
  return undefined;
}

const nextPreset =
  pickPreset(nextPlugin, [
    "flatConfig.coreWebVitals",
    "flatConfig.recommended",
    "configs.coreWebVitals",
    "configs.recommended",
  ]) ?? {};

const hooksPreset =
  pickPreset(reactHooks, [
    "configs.flat.recommended",
    "configs.recommended",
    "configs.flat.recommended-latest",
    "configs.recommended-latest",
  ]) ?? {};

/** ESLint configuration for the Next.js web application. */
export const nextConfig = tseslint.config(...baseConfig, nextPreset, hooksPreset, {
  languageOptions: {
    globals: { ...globals.browser, ...globals.node },
    parserOptions: {
      ecmaFeatures: { jsx: true },
    },
  },
  rules: {
    // React Server Components legitimately treat many props as optional and
    // frequently narrow union-typed API payloads in render code.
    "@typescript-eslint/no-misused-promises": [
      "error",
      { checksVoidReturn: { attributes: false } },
    ],
  },
});

export default nextConfig;
