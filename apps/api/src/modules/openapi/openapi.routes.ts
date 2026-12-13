import { Router } from "express";

import type { Deps } from "../module-deps.js";
import { buildOpenApiDocument } from "./openapi.js";


const SCALAR_CDN = "https://cdn.jsdelivr.net/npm/@scalar/api-reference@1.25.60";

export function createOpenApiRouter(deps: Deps): Router {
  const router = Router();

  let cachedDocument: Record<string, unknown> | null = null;
  const documentOf = (): Record<string, unknown> => {
    cachedDocument ??= buildOpenApiDocument({ deps });
    return cachedDocument;
  };

  router.get("/openapi.json", (_request, response, next) => {
    try {
      if (!deps.env.OPENAPI_ENABLED) {
        response.status(404).json({
          error: {
            code: "NOT_FOUND",
            message: "API documentation is disabled on this deployment",
          },
        });
        return;
      }
      response.setHeader("Cache-Control", "public, max-age=300");
      response.status(200).json(documentOf());
    } catch (error) {
      next(error);
    }
  });

  router.get("/docs", (_request, response, next) => {
    try {
      if (!deps.env.OPENAPI_ENABLED) {
        response.status(404).type("text/plain").send("API documentation is disabled on this deployment");
        return;
      }

      response.setHeader(
        "Content-Security-Policy",
        [
          "default-src 'none'",
          `script-src ${SCALAR_CDN}`,
          "style-src 'unsafe-inline'",
          "img-src data:",
          "font-src data:",
          "connect-src 'self'",
          "base-uri 'none'",
          "form-action 'none'",
          "frame-ancestors 'none'",
        ].join("; "),
      );
      response.setHeader("Referrer-Policy", "no-referrer");
      response.setHeader("X-Content-Type-Options", "nosniff");
      response.setHeader("Cache-Control", "no-store");
      response.type("html").status(200).send(referencePage());
    } catch (error) {
      next(error);
    }
  });

  return router;
}

function referencePage(): string {
  return `<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1" />
    <title>Academic Management System — API reference</title>
    <style>
      body { margin: 0; background: #fbfbfa; color: #1a1a19; }
      .notice {
        font: 13px/1.5 ui-sans-serif, system-ui, -apple-system, "Segoe UI", sans-serif;
        padding: 12px 20px;
        border-bottom: 1px solid rgba(26, 26, 25, 0.12);
        background: #fff;
      }
      .notice strong { font-weight: 600; }
      .notice code {
        font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
        font-size: 12px;
      }
    </style>
  </head>
  <body>
    <p class="notice">
      <strong>Session-authenticated API.</strong> Sign in through the portal first; the
      reference below uses your browser's session cookie. Mutating requests additionally
      require the <code>x-csrf-token</code> header returned by
      <code>GET /api/v1/auth/session</code>.
    </p>
    <script id="api-reference" data-url="openapi.json"></script>
    <script src="${SCALAR_CDN}"></script>
  </body>
</html>
`;
}
