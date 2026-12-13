// @ts-check
import globals from "globals";
import tseslint from "typescript-eslint";
import { baseConfig } from "./base.mjs";

/** ESLint configuration for Node.js services (API and worker). */
export const nodeConfig = tseslint.config(...baseConfig, {
  languageOptions: {
    globals: { ...globals.node },
  },
  rules: {
    // Server code logs through Pino; raw console usage is a lint error except in
    // the bootstrap files, which must be able to report pre-logger failures.
    "no-console": ["error", { allow: ["warn", "error"] }],
  },
});

export default nodeConfig;
