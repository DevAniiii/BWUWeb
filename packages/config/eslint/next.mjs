// @ts-check
import nextPlugin from "@next/eslint-plugin-next";
import reactHooks from "eslint-plugin-react-hooks";
import globals from "globals";
import tseslint from "typescript-eslint";
import { baseConfig } from "./base.mjs";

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

export const nextConfig = tseslint.config(...baseConfig, nextPreset, hooksPreset, {
  languageOptions: {
    globals: { ...globals.browser, ...globals.node },
    parserOptions: {
      ecmaFeatures: { jsx: true },
    },
  },
  rules: {
    "@typescript-eslint/no-misused-promises": [
      "error",
      { checksVoidReturn: { attributes: false } },
    ],
  },
});

export default nextConfig;
