import { Router, type Request, type Response } from "express";
import { z } from "zod";

import {
  buildPaginationMeta,
  correctAssessmentResultRequestSchema,
  createAssessmentRequestSchema,
  listAssessmentRevisionsQuerySchema,
  listAssessmentsQuerySchema,
  objectIdSchema,
  publishAssessmentRequestSchema,
  saveAssessmentResultsRequestSchema,
  studentAssessmentsQuerySchema,
  unpublishAssessmentRequestSchema,
  updateAssessmentRequestSchema,
  type ListAssessmentsQuery,
  type ListQuery,
  type StudentAssessmentsQuery,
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

import { createAssessmentsService } from "./assessments.service.js";


const resultParamSchema = idParamSchema.extend({ studentUserId: objectIdSchema });
const offeringParamSchema = z.object({ offeringId: objectIdSchema });

export function createAssessmentsRouter(deps: Deps): Router {
  const router = Router();
  const service = createAssessmentsService(deps);

  const readAny = deps.requirePermission("assessment:read:any");
  const canDefine = deps.requirePermission("assessment:define");


  router.get(
    "/assessments",
    deps.authenticate,
    readAny,
    validateQuery(listAssessmentsQuerySchema),
    async (req: Request, res: Response): Promise<void> => {
      const query = queryOf<ListAssessmentsQuery>(req);
      const result = await service.listAssessments(query, principalOf(req));
      sendPaginated(
        res,
        result.items,
        buildPaginationMeta(query.page, query.pageSize, result.total),
      );
    },
  );

  router.post(
    "/assessments",
    deps.requireCsrf,
    deps.authenticate,
    canDefine,
    validateBody(createAssessmentRequestSchema),
    async (req: Request, res: Response): Promise<void> => {
      const created = await service.createAssessment(
        bodyOf(req),
        principalOf(req),
      );
      sendCreated(res, created);
    },
  );


  router.get(
    "/assessments/offerings/:offeringId/report",
    deps.authenticate,
    deps.requirePermission("report:read"),
    validateParams(offeringParamSchema),
    async (req: Request, res: Response): Promise<void> => {
      const { offeringId } = paramsOf<{ offeringId: string }>(req);
      sendSuccess(res, await service.offeringReport(offeringId, principalOf(req)));
    },
  );

  router.get(
    "/assessments/offerings/:offeringId/export",
    deps.authenticate,
    deps.requirePermission("assessment:export"),
    validateParams(offeringParamSchema),
    async (req: Request, res: Response): Promise<void> => {
      const { offeringId } = paramsOf<{ offeringId: string }>(req);
      const file = await service.exportMarks(offeringId, principalOf(req));
      res.setHeader("Content-Type", "text/csv; charset=utf-8");
      res.setHeader("Content-Disposition", `attachment; filename="${file.fileName}"`);
      res.setHeader("Cache-Control", "no-store");
      res.status(200).send(file.csv);
    },
  );

  router.get(
    "/assessments/:id",
    deps.authenticate,
    readAny,
    validateParams(idParamSchema),
    async (req: Request, res: Response): Promise<void> => {
      const { id } = paramsOf<{ id: string }>(req);
      sendSuccess(res, await service.getAssessment(id, principalOf(req)));
    },
  );

  router.patch(
    "/assessments/:id",
    deps.requireCsrf,
    deps.authenticate,
    canDefine,
    validateParams(idParamSchema),
    validateBody(updateAssessmentRequestSchema),
    async (req: Request, res: Response): Promise<void> => {
      const { id } = paramsOf<{ id: string }>(req);
      sendSuccess(res, await service.updateAssessment(id, bodyOf(req), principalOf(req)));
    },
  );

  router.post(
    "/assessments/:id/archive",
    deps.requireCsrf,
    deps.authenticate,
    canDefine,
    validateParams(idParamSchema),
    async (req: Request, res: Response): Promise<void> => {
      const { id } = paramsOf<{ id: string }>(req);
      await service.archiveAssessment(id, principalOf(req));
      sendSuccess(res, { id });
    },
  );


  router.get(
    "/assessments/:id/results",
    deps.authenticate,
    readAny,
    validateParams(idParamSchema),
    async (req: Request, res: Response): Promise<void> => {
      const { id } = paramsOf<{ id: string }>(req);
      sendSuccess(res, await service.getMarksGrid(id, principalOf(req)));
    },
  );

  router.put(
    "/assessments/:id/results",
    deps.requireCsrf,
    deps.authenticate,
    deps.requirePermission("assessment:result:write"),
    deps.idempotency,
    validateParams(idParamSchema),
    validateBody(saveAssessmentResultsRequestSchema),
    async (req: Request, res: Response): Promise<void> => {
      const { id } = paramsOf<{ id: string }>(req);
      sendSuccess(res, await service.saveResults(id, bodyOf(req), principalOf(req)));
    },
  );

  router.post(
    "/assessments/:id/publish",
    deps.requireCsrf,
    deps.authenticate,
    deps.requirePermission("assessment:result:publish"),
    deps.idempotency,
    validateParams(idParamSchema),
    validateBody(publishAssessmentRequestSchema),
    async (req: Request, res: Response): Promise<void> => {
      const { id } = paramsOf<{ id: string }>(req);
      sendSuccess(res, await service.publish(id, bodyOf(req), principalOf(req)));
    },
  );

  router.post(
    "/assessments/:id/unpublish",
    deps.requireCsrf,
    deps.authenticate,
    deps.requirePermission("assessment:result:unpublish"),
    validateParams(idParamSchema),
    validateBody(unpublishAssessmentRequestSchema),
    async (req: Request, res: Response): Promise<void> => {
      const { id } = paramsOf<{ id: string }>(req);
      sendSuccess(res, await service.unpublish(id, bodyOf(req), principalOf(req)));
    },
  );

  router.post(
    "/assessments/:id/results/:studentUserId/correct",
    deps.requireCsrf,
    deps.authenticate,
    deps.requirePermission("assessment:result:correct"),
    deps.idempotency,
    validateParams(resultParamSchema),
    validateBody(correctAssessmentResultRequestSchema),
    async (req: Request, res: Response): Promise<void> => {
      const { id, studentUserId } = paramsOf<{ id: string; studentUserId: string }>(req);
      sendSuccess(
        res,
        await service.correctResult(id, studentUserId, bodyOf(req), principalOf(req)),
      );
    },
  );

  router.get(
    "/assessments/:id/revisions",
    deps.authenticate,
    readAny,
    validateParams(idParamSchema),
    validateQuery(listAssessmentRevisionsQuerySchema),
    async (req: Request, res: Response): Promise<void> => {
      const { id } = paramsOf<{ id: string }>(req);
      const query = queryOf<ListQuery>(req);
      const result = await service.listRevisions(id, query, principalOf(req));
      sendPaginated(
        res,
        result.items,
        buildPaginationMeta(query.page, query.pageSize, result.total),
      );
    },
  );


  router.get(
    "/me/assessments",
    deps.authenticate,
    deps.requirePermission("assessment:read:self"),
    validateQuery(studentAssessmentsQuerySchema),
    async (req: Request, res: Response): Promise<void> => {
      const principal = principalOf(req);
      const query = queryOf<StudentAssessmentsQuery>(req);
      sendSuccess(
        res,
        await service.studentView({
          studentUserId: principal.userId,
          ...(query.termId !== undefined ? { termId: query.termId } : {}),
          ...(query.courseOfferingId !== undefined
            ? { courseOfferingId: query.courseOfferingId }
            : {}),
        }),
      );
    },
  );

  router.get(
    "/me/assessments/offerings/:offeringId",
    deps.authenticate,
    deps.requirePermission("assessment:read:self"),
    validateParams(offeringParamSchema),
    async (req: Request, res: Response): Promise<void> => {
      const principal = principalOf(req);
      const { offeringId } = paramsOf<{ offeringId: string }>(req);
      sendSuccess(
        res,
        await service.studentOfferingView({
          studentUserId: principal.userId,
          courseOfferingId: offeringId,
        }),
      );
    },
  );

  return router;
}
