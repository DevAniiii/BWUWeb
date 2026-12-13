// @ts-check
import { nextConfig } from "@ams/config/eslint/next";

/**
 * `@ams/ui` is consumed only by the Next.js application, so it lints under the
 * same ruleset: the React hooks rules and the JSX parser options both apply.
 */
export default nextConfig;
