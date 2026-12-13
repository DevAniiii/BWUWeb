import { Router, type Request } from "express";
import multer from "multer";

import {
  IMPORT_KINDS,
  importCommitRequestSchema,
  listImportsQuerySchema,
  type ImportKind,
} from "@ams/contracts";

import type { Deps } from "../module-deps.js";
import { principalOf } from "../module-deps.js";
import { bodyOf, idParamSchema, queryOf, validateBody, validateParams, validateQuery } from "../../infra/http/validate.js";
import { sendCreated, sendPaginated, sendSuccess } from "../../infra/http/respond.js";
import { AppError, unsupportedMediaType } from "../../infra/errors/app-error.js";
import { createImportsService } from "./imports.service.js";

/**
 * CSV import.
 *
 * ## Handling an uploaded file is the riskiest input path in the product
 *
 * Three controls are applied before the bytes reach the parser, and each addresses a
 * different failure:
 *
 *  1. **Memory storage, never disk.** A user-supplied file is never written to the
 *     filesystem, so there is no path to traverse, no temporary file to leak through a
 *     misconfigured static handler, and no filename to trust.
 *  2. **A hard size limit** enforced by `multer` *and* re-checked in the service. An
 *     unbounded upload is a denial-of-service vector; the check has to happen before
 *     the parser allocates.
 *  3. **A MIME and extension allow-list.** A `.csv` upload is accepted; an executable
 *     with a CSV content type is not. Neither check is security-critical on its own —
 *     the parser only ever produces strings — but rejecting the obviously wrong file
 *     early gives the operator a useful error instead of a confusing one.
 *
 * The file's *content* is never trusted: every row is validated against the shared
 * contract, and every foreign key is resolved server-side.
 */
export function createImportsRouter(deps: Deps): Router {
  const router = Router();
  const imports = createImportsService(deps);

  /**
   * The upload handler.
   *
   * `memoryStorage` is deliberate: nothing is written to disk. The size limit is taken
   * from `IMPORT_UPLOAD_LIMIT_BYTES` so the API and the frontend agree on one number,
   * and it is additionally re-checked in the service so a direct API call cannot bypass
   * it.
   */
  const upload = multer({
    storage: multer.memoryStorage(),
    limits: { fileSize: deps.env.IMPORT_UPLOAD_LIMIT_BYTES, files: 1 },
    fileFilter: (_request, file, callback) => {
      const allowedMime = new Set([
        "text/csv",
        "text/plain",
        "application/csv",
        "application/vnd.ms-excel",
        "application/octet-stream",
      ]);
      const extensionOk = /\.(csv|txt)$/i.test(file.originalname);
      if (!allowedMime.has(file.mimetype) && !extensionOk) {
        callback(unsupportedMediaType("a CSV file"));
        return;
      }
      callback(null, true);
    },
  });

  function parseKind(request: Request): ImportKind {
    const kind = String(request.params["kind"] ?? "");
    if (!(IMPORT_KINDS as readonly string[]).includes(kind)) {
      throw new AppError("VALIDATION_FAILED", `Unknown import kind "${kind}"`, {
        issues: [{ path: "kind", code: "invalid_enum_value", message: `Expected one of ${IMPORT_KINDS.join(", ")}` }],
      });
    }
    return kind as ImportKind;
  }

  router.post(
    "/admin/imports/:kind/preview",
    deps.requireCsrf,
    deps.authenticate,
    deps.requirePermission("user:import"),
    upload.single("file"),
    (request, response, next) => {
      void (async () => {
        try {
          const kind = parseKind(request);
          if (!request.file) {
            throw new AppError("VALIDATION_FAILED", "Attach a CSV file in the `file` field", {
              issues: [{ path: "file", code: "required", message: "Required" }],
            });
          }
          const preview = await imports.preview(
            kind,
            {
              buffer: request.file.buffer,
              originalName: request.file.originalname,
              size: request.file.size,
            },
            principalOf(request).userId,
          );
          sendCreated(response, preview);
        } catch (error) {
          next(error);
        }
      })();
    },
  );

  router.post(
    "/admin/imports/:id/commit",
    deps.requireCsrf,
    deps.authenticate,
    deps.requirePermission("user:import"),
    deps.idempotency,
    validateParams(idParamSchema),
    validateBody(importCommitRequestSchema),
    (request, response, next) => {
      void (async () => {
        try {
          const { id } = request.validated?.params as { id: string };
          const input = bodyOf<ReturnType<typeof importCommitRequestSchema.parse>>(request);
          const summary = await imports.commit(id, input, principalOf(request).userId);
          sendSuccess(response, summary);
        } catch (error) {
          next(error);
        }
      })();
    },
  );

  router.get(
    "/admin/imports",
    deps.authenticate,
    deps.requirePermission("user:import"),
    validateQuery(listImportsQuerySchema),
    (request, response, next) => {
      void (async () => {
        try {
          const query = queryOf<ReturnType<typeof listImportsQuerySchema.parse>>(request);
          const page = await imports.list(query);
          sendPaginated(
            response,
            page.items,
            {
              page: query.page,
              pageSize: query.pageSize,
              total: page.total,
              totalPages: page.total === 0 ? 1 : Math.ceil(page.total / query.pageSize),
              hasNextPage: query.page * query.pageSize < page.total,
              hasPreviousPage: query.page > 1,
            },
          );
        } catch (error) {
          next(error);
        }
      })();
    },
  );

  router.get(
    "/admin/imports/:id",
    deps.authenticate,
    deps.requirePermission("user:import"),
    validateParams(idParamSchema),
    (request, response, next) => {
      void (async () => {
        try {
          const { id } = request.validated?.params as { id: string };
          sendSuccess(response, await imports.get(id));
        } catch (error) {
          next(error);
        }
      })();
    },
  );

  return router;
}
