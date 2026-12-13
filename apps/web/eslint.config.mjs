// @ts-check
import { nextConfig } from "@ams/config/eslint/next";

/**
 * The web application lints under the shared Next.js preset: the base strict
 * TypeScript rules plus the Core Web Vitals and React hooks rules. Configuration
 * files themselves are ignored by the base config, so this file is not linted.
 */
export default nextConfig;
