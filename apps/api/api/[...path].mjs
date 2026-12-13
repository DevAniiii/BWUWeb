/**
 * Vercel serverless entry for the API.
 *
 * ## Why the file is a catch-all
 *
 * `api/[...path].mjs` matches every path under `/api`, and the function receives the
 * **original** URL. Express therefore sees `/api/v1/auth/login` and routes it against its
 * `/api/v1` base path exactly as it does locally. A fixed file plus a catch-all rewrite would
 * not work: the rewrite replaces the URL, so Express would receive the function's own path.
 *
 * ## Why the extension is `.mjs`
 *
 * The package declares `"type": "module"`. Vercel's function loader resolves a bare `.js`
 * inside `api/` as CommonJS unless told otherwise, so an ESM file with a `.js` extension fails
 * to register — and the symptom is a bare `NOT_FOUND` from the router for every path, which
 * looks like a routing mistake and hides the cause. `.mjs` is unambiguously an ES module.
 *
 * ## Why the import is static
 *
 * A static import is followed by the bundler, so `dist/serverless.js` is guaranteed to be
 * included in the function. A dynamic `import()` relies on `includeFiles` matching, and when
 * that misses, the failure appears only at invocation as an opaque
 * `FUNCTION_INVOCATION_FAILED`.
 *
 * ## Why this file does almost nothing
 *
 * It is a five-line adapter. All of the application — configuration, connections, middleware,
 * routes — lives in `src/serverless.ts`, which builds the Express app once per warm instance.
 * Keeping the platform's front door trivial means the deployment cannot drift from the code
 * that actually runs locally.
 */
import handler from "../dist/serverless.js";

export default handler;
