import { Router, type Request, type RequestHandler, type Response } from "express";
import { z, type ZodType } from "zod";

import {
  buildPaginationMeta,
  createAcademicTermRequestSchema,
  createAcademicYearRequestSchema,
  createBatchRequestSchema,
  createDepartmentRequestSchema,
  createProgrammeRequestSchema,
  createSectionRequestSchema,
  listAcademicTermsQuerySchema,
  listAcademicYearsQuerySchema,
  listBatchesQuerySchema,
  listDepartmentsQuerySchema,
  listProgrammesQuerySchema,
  listSectionsQuerySchema,
  reasonSchema,
  updateAcademicTermRequestSchema,
  updateAcademicYearRequestSchema,
  updateBatchRequestSchema,
  updateDepartmentRequestSchema,
  updateProgrammeRequestSchema,
  updateSectionRequestSchema,
  type AcademicStructureTree,
  } from "@ams/contracts";

import { sendCreated, sendPaginated, sendSuccess } from "../../infra/http/respond.js";
import {
  bodyOf,
  idParamSchema,
  paramsOf,
  queryOf,
  validateBody,
  validateParams,
  validateQuery,
} from "../../infra/http/validate.js";
import { principalOf, type Deps } from "../module-deps.js";
import {
  createAcademicService,
  type AcademicCreateInput,
  type AcademicKind,
  type AcademicListQuery,
  type AcademicUpdateInput,
} from "./academic.service.js";

/**
 * Academic structure routes.
 *
 * A handler performs no business logic: it reads the validated payload, calls one
 * service method and shapes the response. That keeps the authorisation order
 * (`authenticate` → `requirePermission` → `validate` → handler) identical on every
 * route and means a route can never accidentally reach the database before its
 * caller has been checked.
 *
 * Archive takes a reason because the audit entry for an archived record must say
 * why: structural records are never deleted, so the reason is the only record of
 * intent that survives.
 */

const archiveRequestSchema = z.object({ reason: reasonSchema });

/** Forwards a rejected handler promise into Express's error pipeline. */
const handle =
  (fn: (req: Request, res: Response) => Promise<void>): RequestHandler =>
  (req, res, next) => {
    fn(req, res).catch(next);
  };

interface KindRouteConfig {
  readonly path: string;
  readonly kind: AcademicKind;
  readonly createSchema: ZodType;
  readonly updateSchema: ZodType;
  readonly listSchema: ZodType;
  readonly serialise: (item: unknown) => unknown;
}

const MANAGEMENT_PERMISSION = "academic:structure:manage" as const;
const READ_PERMISSION = "academic:structure:read" as const;

export function createAcademicRouter(deps: Deps): Router {
  const router = Router();
  const service = createAcademicService(deps);

  const configs: readonly KindRouteConfig[] = [
    {
      path: "departments",
      kind: "department",
      createSchema: createDepartmentRequestSchema,
      updateSchema: updateDepartmentRequestSchema,
      listSchema: listDepartmentsQuerySchema,
      serialise: (item) => item,
    },
    {
      path: "programmes",
      kind: "programme",
      createSchema: createProgrammeRequestSchema,
      updateSchema: updateProgrammeRequestSchema,
      listSchema: listProgrammesQuerySchema,
      serialise: (item) => item,
    },
    {
      path: "academic-years",
      kind: "academicYear",
      createSchema: createAcademicYearRequestSchema,
      updateSchema: updateAcademicYearRequestSchema,
      listSchema: listAcademicYearsQuerySchema,
      serialise: (item) => item,
    },
    {
      path: "academic-terms",
      kind: "academicTerm",
      createSchema: createAcademicTermRequestSchema,
      updateSchema: updateAcademicTermRequestSchema,
      listSchema: listAcademicTermsQuerySchema,
      serialise: (item) => item,
    },
    {
      path: "batches",
      kind: "batch",
      createSchema: createBatchRequestSchema,
      updateSchema: updateBatchRequestSchema,
      listSchema: listBatchesQuerySchema,
      serialise: (item) => item,
    },
    {
      path: "sections",
      kind: "section",
      createSchema: createSectionRequestSchema,
      updateSchema: updateSectionRequestSchema,
      listSchema: listSectionsQuerySchema,
      serialise: (item) => item,
    },
  ];

  // The whole tree in one response; any authenticated role with structure read.
  router.get(
    "/academic/structure",
    deps.authenticate,
    deps.requirePermission(READ_PERMISSION),
    handle(async (_req, res) => {
      const tree: AcademicStructureTree = await service.getStructureTree();
      sendSuccess(res, tree);
    }),
  );

  for (const config of configs) {
    router.get(
      `/${config.path}`,
      deps.authenticate,
      deps.requirePermission(READ_PERMISSION),
      validateQuery(config.listSchema),
      handle(async (req, res) => {
        const query = queryOf<AcademicListQuery>(req);
        const result = await service.list(config.kind, query);
        sendPaginated(
          res,
          result.items.map(config.serialise),
          buildPaginationMeta(query.page, query.pageSize, result.total),
        );
      }),
    );

    router.post(
      `/${config.path}`,
      deps.requireCsrf,
      deps.authenticate,
      deps.requirePermission(MANAGEMENT_PERMISSION),
      validateBody(config.createSchema),
      handle(async (req, res) => {
        const created = await service.create(
          config.kind,
          bodyOf<AcademicCreateInput>(req),
          principalOf(req).userId,
        );
        sendCreated(res, config.serialise(created));
      }),
    );

    router.get(
      `/${config.path}/:id`,
      deps.authenticate,
      deps.requirePermission(READ_PERMISSION),
      validateParams(idParamSchema),
      handle(async (req, res) => {
        const { id } = paramsOf<{ id: string }>(req);
        const record = await service.get(config.kind, id);
        sendSuccess(res, config.serialise(record));
      }),
    );

    router.patch(
      `/${config.path}/:id`,
      deps.requireCsrf,
      deps.authenticate,
      deps.requirePermission(MANAGEMENT_PERMISSION),
      validateParams(idParamSchema),
      validateBody(config.updateSchema),
      handle(async (req, res) => {
        const { id } = paramsOf<{ id: string }>(req);
        const updated = await service.update(
          config.kind,
          id,
          bodyOf<AcademicUpdateInput>(req),
          principalOf(req).userId,
        );
        sendSuccess(res, config.serialise(updated));
      }),
    );

    router.post(
      `/${config.path}/:id/archive`,
      deps.requireCsrf,
      deps.authenticate,
      deps.requirePermission(MANAGEMENT_PERMISSION),
      validateParams(idParamSchema),
      validateBody(archiveRequestSchema),
      handle(async (req, res) => {
        const { id } = paramsOf<{ id: string }>(req);
        const { reason } = bodyOf<{ reason: string }>(req);
        const archived = await service.archive(config.kind, id, reason, principalOf(req).userId);
        sendSuccess(res, config.serialise(archived));
      }),
    );
  }

  return router;
}
