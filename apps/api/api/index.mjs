/**
 * Vercel serverless entry for the API.
 *
 * ## Why one fixed file instead of a catch-all
 *
 * Vercel's file-system router only supports single-segment dynamic names for
 * functions outside a framework (`api/[id].mjs`). A bracket catch-all such as
 * `api/[...path].mjs` is read as one segment, so `/api/posts` reaches the
 * function but `/api/v1/auth/session` is answered by Vercel with a bare 404
 * before the function ever runs. The fix is a single `api/index.mjs` plus a
 * rewrite in `vercel.json` that sends every `/api/*` request to it.
 *
 * ## Why the URL is rebuilt
 *
 * A rewrite may deliver either the original URL or the destination plus the
 * captured segments as a query parameter. The adapter below normalises both
 * shapes back to the path Express expects (`/api/v1/auth/session`). The
 * capture parameter is stripped so route-level query validation never sees it.
 *
 * ## Why the import is static
 *
 * A static import is followed by the bundler, so `dist/serverless.js` is
 * guaranteed to be included in the function. A dynamic `import()` relies on
 * `includeFiles` matching, and when that misses, the failure appears only at
 * invocation as an opaque `FUNCTION_INVOCATION_FAILED`.
 *
 * ## Why this file does almost nothing
 *
 * It is a small adapter. All of the application — configuration, connections,
 * middleware, routes — lives in `src/serverless.ts`, which builds the Express
 * app once per warm instance.
 */
import handler from "../dist/serverless.js";

const CAPTURE_PARAM = "__ams_path";

export default function vercelHandler(request, response) {
  const url = new URL(request.url ?? "/", "http://localhost");
  const captured = url.searchParams.get(CAPTURE_PARAM);

  if (captured !== null) {
    url.searchParams.delete(CAPTURE_PARAM);
    const query = url.searchParams.toString();
    const path = captured.replace(/^\/+/, "");
    request.url = `/api/${path}${query ? `?${query}` : ""}`;
  }

  return handler(request, response);
}
