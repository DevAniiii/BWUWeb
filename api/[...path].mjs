/**
 * Vercel serverless entry — repository-root variant.
 *
 * ## Why there are two of these
 *
 * `apps/api/api/[...path].js` is the correct entry when the Vercel project's **Root
 * Directory** is set to `apps/api`. That setting is easy to miss, and when it is missed Vercel
 * looks for a function under `<repo-root>/api/` instead, finds nothing, and every request —
 * including `/` — returns a plain 404 with no explanation.
 *
 * This file sits at the repository root so the API project also works with Root Directory
 * left **empty**. Either configuration now deploys successfully:
 *
 *   Root Directory = apps/api  →  apps/api/api/[...path].js
 *   Root Directory = (empty)   →  api/[...path].mjs   ← this file
 *
 * Both load the same built bundle, so behaviour is identical. The web project is unaffected:
 * its Root Directory is `apps/web`, so it never sees either file.
 *
 * ## Why `.mjs`
 *
 * The root `package.json` has no `"type": "module"`, so a plain `.js` file here is parsed as
 * CommonJS first and only then reparsed as ESM. That reparse is fragile across runtimes; the
 * explicit `.mjs` extension removes the ambiguity entirely.
 */

/** Memoised across warm invocations, so the container is built once per instance. */
let handlerPromise = null;

export default async function vercelHandler(request, response) {
  handlerPromise ??= import("../apps/api/dist/serverless.js")
    .then((module) => module.default)
    .catch((error) => {
      // Never memoise a failure: the next invocation should retry rather than inherit it.
      handlerPromise = null;
      throw error;
    });

  let handler;
  try {
    handler = await handlerPromise;
  } catch (error) {
    response.statusCode = 503;
    response.setHeader("content-type", "application/json");
    response.end(
      JSON.stringify({
        error: {
          code: "SERVICE_UNAVAILABLE",
          message:
            "The API bundle is missing. The build must run `pnpm --filter @ams/api build` before deploying.",
        },
      }),
    );
    console.error("failed to load the API bundle", error);
    return;
  }

  return handler(request, response);
}
