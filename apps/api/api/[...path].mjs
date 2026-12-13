/**
 * Vercel serverless entry for the API.
 *
 * ## Why the file is a catch-all
 *
 * `api/[...path].js` matches every path under `/api`, and the function receives the
 * **original** URL rather than the path of the function file. Express therefore sees
 * `/api/v1/auth/login` and matches it against its `/api/v1` base path exactly as it does in
 * the long-running deployment.
 *
 * A fixed file (`api/index.js`) plus a catch-all rewrite would not do this: the rewrite
 * replaces the URL, so Express would receive `/api/index.js` and be unable to route it. No
 * rewrite is declared, because none is needed.
 *
 * ## Why this is JavaScript and not TypeScript
 *
 * Vercel collects function files from `api/` before the project's build command runs, so a
 * TypeScript handler importing the application source would be compiled against files that do
 * not exist yet. This file is therefore plain JavaScript whose only job is to load the built
 * bundle at request time. The application itself remains TypeScript, type-checked and bundled
 * by tsup.
 *
 * The extension is `.mjs`, not `.js`, and that is deliberate. The package declares
 * `"type": "module"`, and Vercel's function loader resolves a bare `.js` inside `api/` as
 * CommonJS unless it is told otherwise — so the file parsed as CommonJS, hit the `export
 * default` statement, and failed to register as a function at all. The result was a plain
 * `NOT_FOUND` from Vercel's router for every path, including `/`, which looks exactly like a
 * routing mistake and hides the real cause. `.mjs` is unambiguously an ES module, so the
 * loader cannot misclassify it.
 *
 * ## Why the import is dynamic
 *
 * A missing build then surfaces as a clear 503 rather than crashing the function during
 * module evaluation, which Vercel reports as an opaque invocation error.
 */

/** Memoised across warm invocations, so the container is built once per instance. */
let handlerPromise = null;

export default async function vercelHandler(request, response) {
  handlerPromise ??= import("../dist/serverless.js")
    .then((module) => module.default)
    .catch((error) => {
      // Do not memoise a failure: the next invocation should retry rather than inherit it.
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
            "The API bundle is missing. Ensure the build command runs `pnpm --filter @ams/api build` before deploying.",
        },
      }),
    );
    console.error("failed to load the API bundle", error);
    return;
  }

  return handler(request, response);
}
