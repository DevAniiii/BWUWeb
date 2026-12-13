import { Types } from "mongoose";

import {
  ATTENDANCE_STATUSES,
  RESULT_STATUSES,
  buildPaginationMeta,
  hasPermission,
  type CorrectionRequestDto,
  type CreateCorrectionRequest,
  type ListCorrectionRequestsQuery,
  type ReviewCorrectionRequest,
} from "@ams/contracts";
import { validateMark } from "@ams/domain";

import { CACHE_GROUPS, assessmentDomains, attendanceDomains } from "../../infra/cache/domains.js";
import { COLLECTIONS } from "../../infra/db/schema-conventions.js";
import {
  conflict,
  invalidStateTransition,
  notFound,
  scopeDenied,
  validationError,
} from "../../infra/errors/app-error.js";
import { withTransaction } from "../../infra/mongo.js";
import { toCalendarDate, toId, toIso, toUserRef } from "../../infra/serialisation.js";
import type { AuthenticatedPrincipal } from "../../types/express.js";
import { assertInstructorScope } from "../auth/authorization.middleware.js";
import type { Deps } from "../module-deps.js";
import { AssessmentResultModel } from "../assessments/assessment-result.model.js";
import { AssessmentRevisionModel } from "../assessments/assessment-revision.model.js";
import type { AssessmentRevisionFields } from "../assessments/assessment-revision.model.js";
import { AssessmentDefinitionModel, newResultsVersion } from "../assessments/assessment-definition.model.js";
import { AttendanceRecordModel } from "../attendance/attendance-record.model.js";
import { AttendanceSessionModel } from "../attendance/attendance-session.model.js";
import {
  CorrectionRequestModel,
  type CorrectionRequestFields,
} from "./correction-request.model.js";

/**
 * Correction requests.
 *
 * The whole point of the module is that an approval is *applied* atomically with
 * the decision that authorised it. So an approval runs inside one transaction that:
 *
 *   1. updates `attendance_records` (or `assessment_results`, plus an
 *      `assessment_result_revisions` row) with a `version` bump and the correction
 *      counters the UI surfaces;
 *   2. marks the request approved, recording who decided and when;
 *   3. writes the audit entry.
 *
 * Either all three land or none do. A mark cannot change without a recorded
 * decision, and a request cannot read "approved" without the change having been
 * applied — which is what an investigation needs to be able to rely on.
 *
 * Cache invalidation happens **after** the transaction commits. Invalidating first
 * would open a window in which a fresh read repopulates the cache with the old
 * value, and the invalidation would then be lost.
 */

const CORRECTION_RESOURCE = "correction_request";

interface CorrectionRow extends CorrectionRequestFields {
  _id: Types.ObjectId;
}

interface PaginatedCorrections {
  readonly items: CorrectionRequestDto[];
  readonly total: number;
}

export interface CorrectionsService {
  request(input: CreateCorrectionRequest, principal: AuthenticatedPrincipal): Promise<CorrectionRequestDto>;
  list(query: ListCorrectionRequestsQuery, principal: AuthenticatedPrincipal): Promise<PaginatedCorrections>;
  review(
    id: string,
    input: ReviewCorrectionRequest,
    principal: AuthenticatedPrincipal,
  ): Promise<CorrectionRequestDto>;
  withdraw(id: string, reason: string, principal: AuthenticatedPrincipal): Promise<CorrectionRequestDto>;
}

export function createCorrectionsService(deps: Deps): CorrectionsService {
  const { logger } = deps;

  function oid(value: string | null | undefined): Types.ObjectId | null {
    if (!value || !Types.ObjectId.isValid(value)) return null;
    return new Types.ObjectId(value);
  }

  /** ObjectId for a value the caller has already established exists. */
  function requireOid(value: string | null | undefined, label: string): Types.ObjectId {
    const parsed = oid(value);
    if (!parsed) throw notFound(label, value ?? "");
    return parsed;
  }

  function isDuplicateKeyError(error: unknown): boolean {
    return typeof error === "object" && error !== null && (error as { code?: unknown }).code === 11000;
  }

  function canReview(principal: AuthenticatedPrincipal): boolean {
    return hasPermission(principal.permissions, "correction:review");
  }

  // ————————————————————————————— resource access —————————————————————————————

  /**
   * Reads the underlying record and the academic context a reviewer needs.
   *
   * Both reads are point lookups on a primary key; nothing here scales with the
   * number of requests on a page.
   */
  async function loadResource(input: {
    readonly resourceType: "attendance_record" | "assessment_result";
    readonly resourceId: string;
  }): Promise<{
    courseOfferingId: string;
    studentUserId: string;
    currentValue: {
      status: string | null;
      marks: number | null;
      maxMarks: number | null;
      sessionDate: Date | null;
      assessmentTitle: string | null;
    };
    assessmentId: string | null;
    maxMarks: number | null;
  }> {
    const resourceId = oid(input.resourceId);
    if (!resourceId) throw notFound("Correction target", input.resourceId);

    if (input.resourceType === "attendance_record") {
      const record = await AttendanceRecordModel.findById(resourceId).lean();
      if (!record) throw notFound("Attendance record", input.resourceId);
      const session = await AttendanceSessionModel.findById(record.sessionId)
        .select("date")
        .lean();
      return {
        courseOfferingId: toId(record.courseOfferingId),
        studentUserId: toId(record.studentUserId),
        currentValue: {
          status: record.status,
          marks: null,
          maxMarks: null,
          sessionDate: (session?.date) ?? null,
          assessmentTitle: null,
        },
        assessmentId: null,
        maxMarks: null,
      };
    }

    const result = await AssessmentResultModel.findById(resourceId).lean();
    if (!result) throw notFound("Assessment result", input.resourceId);
    const definition = await AssessmentDefinitionModel.findById(result.assessmentId)
      .select("maxMarks title")
      .lean();
    const maxMarks = typeof definition?.maxMarks === "number" ? definition.maxMarks : null;
    return {
      courseOfferingId: toId(result.courseOfferingId),
      studentUserId: toId(result.studentUserId),
      currentValue: {
        status: result.status,
        marks: result.marks,
        maxMarks,
        sessionDate: null,
        assessmentTitle: typeof definition?.title === "string" ? definition.title : null,
      },
      assessmentId: toId(result.assessmentId),
      maxMarks,
    };
  }

  /**
   * Validates the proposed value against the resource's own rules.
   *
   * The attendance and result status vocabularies are different — "late" is not a
   * result outcome and "not_submitted" is not an attendance mark — so a single
   * shared enum would let a request propose a value the target cannot store.
   */
  function validateProposal(
    resourceType: "attendance_record" | "assessment_result",
    proposed: { status: string; marks: number | null },
    maxMarks: number | null,
  ): void {
    if (resourceType === "attendance_record") {
      if (!(ATTENDANCE_STATUSES as readonly string[]).includes(proposed.status)) {
        throw validationError("That is not a valid attendance status", [
          {
            path: "proposedValue.status",
            code: "custom",
            message: `Expected one of ${ATTENDANCE_STATUSES.join(", ")}`,
          },
        ]);
      }
      if (proposed.marks !== null) {
        throw validationError("An attendance mark cannot carry a score", [
          { path: "proposedValue.marks", code: "custom", message: "Remove the mark" },
        ]);
      }
      return;
    }

    if (!(RESULT_STATUSES as readonly string[]).includes(proposed.status)) {
      throw validationError("That is not a valid result status", [
        {
          path: "proposedValue.status",
          code: "custom",
          message: `Expected one of ${RESULT_STATUSES.join(", ")}`,
        },
      ]);
    }
    // Reuse the domain rule rather than restating the maximum check here.
    const problem = validateMark(
      proposed.marks,
      maxMarks ?? Number.POSITIVE_INFINITY,
      proposed.status as (typeof RESULT_STATUSES)[number],
    );
    if (problem) {
      throw validationError(problem, [
        { path: "proposedValue", code: "custom", message: problem },
      ]);
    }
  }

  // ————————————————————————————— serialisation —————————————————————————————

  /**
   * Batched context for a page of requests: student identities, offering labels and
   * the two actor references. At most five queries regardless of page size.
   */
  async function serialiseMany(rows: readonly CorrectionRow[]): Promise<CorrectionRequestDto[]> {
    if (rows.length === 0) return [];
    const { connection } = deps.mongo;

    const studentIds = [...new Set(rows.map((row) => toId(row.studentUserId)))];
    const actorIds = [
      ...new Set(
        rows
          .flatMap((row) => [toId(row.requestedByUserId), row.reviewedByUserId ? toId(row.reviewedByUserId) : ""])
          .filter((value) => value.length > 0),
      ),
    ];
    const offeringIds = [...new Set(rows.map((row) => toId(row.courseOfferingId)))];

    const [profiles, users, offerings] = await Promise.all([
      // Index: `student_profiles.userId` unique.
      connection
        .collection(COLLECTIONS.studentProfiles)
        .find(
          { userId: { $in: studentIds.map((value) => oid(value)).filter((value) => value !== null) } },
          { projection: { userId: 1, fullName: 1, enrollmentNumber: 1 } },
        )
        .toArray(),
      // Index: `users._id` primary key.
      connection
        .collection(COLLECTIONS.users)
        .find(
          { _id: { $in: actorIds.map((value) => oid(value)).filter((value) => value !== null) } },
          { projection: { name: 1, email: 1 } },
        )
        .toArray(),
      // Index: `course_offerings._id` primary key.
      connection
        .collection(COLLECTIONS.courseOfferings)
        .find(
          { _id: { $in: offeringIds.map((value) => oid(value)).filter((value) => value !== null) } },
          { projection: { courseId: 1 } },
        )
        .toArray(),
    ]);

    const courseIds = offerings
      .map((offering) => oid(toId(offering["courseId"])))
      .filter((value): value is Types.ObjectId => value !== null);
    const courses = courseIds.length
      ? // Index: `courses._id` primary key; `code` is unique.
        await connection
          .collection(COLLECTIONS.courses)
          .find({ _id: { $in: courseIds } }, { projection: { code: 1, title: 1 } })
          .toArray()
      : [];

    const profileByUser = new Map(profiles.map((profile) => [toId(profile["userId"]), profile]));
    const courseById = new Map(courses.map((course) => [toId(course["_id"]), course]));
    const courseByOffering = new Map(
      offerings.map((offering) => [toId(offering["_id"]), toId(offering["courseId"])]),
    );
    const userById = new Map(users.map((user) => [toId(user["_id"]), toUserRef(user)]));

    return rows.map((row) => {
      const profile = profileByUser.get(toId(row.studentUserId));
      const course = courseById.get(courseByOffering.get(toId(row.courseOfferingId)) ?? "");
      return {
        id: toId(row._id),
        resourceType: row.resourceType,
        resourceId: toId(row.resourceId),
        context: {
          studentName: typeof profile?.["fullName"] === "string" ? profile["fullName"] : null,
          enrollmentNumber:
            typeof profile?.["enrollmentNumber"] === "string" ? profile["enrollmentNumber"] : null,
          courseCode: typeof course?.["code"] === "string" ? course["code"] : null,
          courseTitle: typeof course?.["title"] === "string" ? course["title"] : null,
          sessionDate: toCalendarDate(row.currentValue.sessionDate),
          assessmentTitle: row.currentValue.assessmentTitle,
          currentStatus: row.currentValue.status,
          currentMarks: row.currentValue.marks,
          maxMarks: row.currentValue.maxMarks,
        },
        proposedValue: {
          status: row.proposedValue.status,
          marks: row.proposedValue.marks ?? null,
        },
        reason: row.reason,
        status: row.status,
        requestedBy: userById.get(toId(row.requestedByUserId)) ?? null,
        requestedAt: toIso(row.requestedAt) ?? new Date(0).toISOString(),
        reviewedBy: row.reviewedByUserId ? (userById.get(toId(row.reviewedByUserId)) ?? null) : null,
        reviewedAt: toIso(row.reviewedAt),
        reviewNote: row.reviewNote,
        appliedAt: toIso(row.appliedAt),
        createdAt: toIso(row.createdAt) ?? new Date(0).toISOString(),
        updatedAt: toIso(row.updatedAt) ?? new Date(0).toISOString(),
      };
    });
  }

  async function loadDto(id: Types.ObjectId): Promise<CorrectionRequestDto> {
    const row = await CorrectionRequestModel.findById(id).lean<CorrectionRow | null>();
    if (!row) throw notFound("Correction request", toId(id));
    const [dto] = await serialiseMany([row]);
    if (!dto) throw notFound("Correction request", toId(id));
    return dto;
  }

  /**
   * Invalidates every cached figure an applied correction can change.
   *
   * The group bumps are the safety net; the domains make the common case precise so
   * one corrected mark does not discard the whole institution's attendance cache.
   */
  async function invalidateAfterChange(input: {
    studentUserId: string;
    courseOfferingId: string;
    assessmentId: string | null;
  }): Promise<void> {
    await deps.cache.invalidate({
      groups: [
        CACHE_GROUPS.attendance,
        CACHE_GROUPS.assessments,
        CACHE_GROUPS.dashboards,
        CACHE_GROUPS.reports,
      ],
      domains: [
        { group: CACHE_GROUPS.attendance, domain: attendanceDomains.summaryForStudent(input.studentUserId) },
        { group: CACHE_GROUPS.attendance, domain: attendanceDomains.historyForStudent(input.studentUserId) },
        { group: CACHE_GROUPS.attendance, domain: attendanceDomains.reportForOffering(input.courseOfferingId) },
        { group: CACHE_GROUPS.attendance, domain: attendanceDomains.sessionsForOffering(input.courseOfferingId) },
        { group: CACHE_GROUPS.assessments, domain: assessmentDomains.studentView(input.studentUserId) },
        { group: CACHE_GROUPS.assessments, domain: assessmentDomains.reportForOffering(input.courseOfferingId) },
        ...(input.assessmentId
          ? [{ group: CACHE_GROUPS.assessments, domain: assessmentDomains.gridForAssessment(input.assessmentId) }]
          : []),
      ],
    });
  }

  // ————————————————————————————— operations —————————————————————————————

  async function request(
    input: CreateCorrectionRequest,
    principal: AuthenticatedPrincipal,
  ): Promise<CorrectionRequestDto> {
    const resource = await loadResource(input);
    validateProposal(input.resourceType, input.proposedValue, resource.maxMarks);

    // Second authorisation layer: a student may ask about their own record; anyone
    // else must be an active instructor on the offering (or hold the review
    // capability, which administrators do).
    if (principal.userId !== resource.studentUserId) {
      await assertInstructorScope(deps, principal, resource.courseOfferingId, {
        allowAnyPermission: "correction:review",
      });
    } else if (!hasPermission(principal.permissions, "correction:request")) {
      throw scopeDenied();
    }

    try {
      const created = await CorrectionRequestModel.create({
        resourceType: input.resourceType,
        resourceId: requireOid(input.resourceId, "Correction target"),
        courseOfferingId: requireOid(resource.courseOfferingId, "Course offering"),
        studentUserId: requireOid(resource.studentUserId, "Student"),
        requestedByUserId: requireOid(principal.userId, "Account"),
        proposedValue: {
          status: input.proposedValue.status,
          marks: input.proposedValue.marks ?? null,
        },
        currentValue: resource.currentValue,
        reason: input.reason,
        status: "pending",
        requestedAt: new Date(),
      });

      await deps.audit.recordStandalone({
        action: "correction.requested",
        resourceType: CORRECTION_RESOURCE,
        resourceId: toId(created._id),
        resourceLabel: `${input.resourceType} ${input.resourceId}`,
        actor: { userId: principal.userId, role: principal.primaryRole },
        reason: input.reason,
        changes: [
          { field: "currentStatus", before: resource.currentValue.status, after: input.proposedValue.status },
          { field: "currentMarks", before: resource.currentValue.marks, after: input.proposedValue.marks },
        ],
      });

      return loadDto(created._id);
    } catch (error) {
      if (isDuplicateKeyError(error)) {
        // The partial unique index refused a second open request for this record.
        throw conflict("There is already a pending correction request for this record");
      }
      throw error;
    }
  }

  async function list(
    query: ListCorrectionRequestsQuery,
    principal: AuthenticatedPrincipal,
  ): Promise<PaginatedCorrections> {
    const page = Math.max(1, query.page);
    const pageSize = Math.min(200, Math.max(1, query.pageSize));

    const filter: Record<string, unknown> = {};
    if (query.status) filter["status"] = query.status;
    if (query.pendingOnly) filter["status"] = "pending";
    if (query.resourceType) filter["resourceType"] = query.resourceType;

    /**
     * The visibility rule is expressed in the query, never in the mapper. Filtering
     * after loading would make the total wrong and, worse, would mean an unauthorised
     * document had already been read out of the database.
     */
    const isReviewer = canReview(principal) && !query.mine;
    if (isReviewer) {
      if (query.requestedByUserId) filter["requestedByUserId"] = oid(query.requestedByUserId);
    } else {
      filter["requestedByUserId"] = oid(principal.userId);
    }

    const sortField =
      query.sortBy === "reviewedAt"
        ? "reviewedAt"
        : query.sortBy === "status"
          ? "status"
          : "requestedAt";
    // Index: `{ status: 1, requestedAt: -1 }` for the inbox, otherwise
    // `{ requestedByUserId: 1, requestedAt: -1 }` for the requester's own list.
    const sort: Record<string, 1 | -1> = { [sortField]: query.sortDir === "asc" ? 1 : -1, _id: -1 };

    const [rows, total] = await Promise.all([
      CorrectionRequestModel.find(filter)
        .sort(sort)
        .skip((page - 1) * pageSize)
        .limit(pageSize)
        .lean<CorrectionRow[]>(),
      CorrectionRequestModel.countDocuments(filter),
    ]);
    return { items: await serialiseMany(rows), total };
  }

  async function review(
    id: string,
    input: ReviewCorrectionRequest,
    principal: AuthenticatedPrincipal,
  ): Promise<CorrectionRequestDto> {
    const requestId = oid(id);
    if (!requestId) throw notFound("Correction request", id);
    const existing = await CorrectionRequestModel.findById(requestId).lean<CorrectionRow | null>();
    if (!existing) throw notFound("Correction request", id);
    if (existing.status !== "pending") {
      throw invalidStateTransition(`This request has already been ${existing.status}`);
    }

    const now = new Date();
    /**
     * The authenticated reviewer. `oid()` returns `ObjectId | null` for the general case,
     * but this path always has a principal — the non-null assertion is expressed as a
     * guard so a future refactor that removes `authenticate` fails loudly instead of
     * writing a null actor into the audit trail.
     */
    const reviewerId = oid(principal.userId);
    if (!reviewerId) throw notFound("Reviewer");

    if (input.decision === "reject") {
      const updated = await CorrectionRequestModel.findByIdAndUpdate(
        requestId,
        {
          $set: {
            status: "rejected",
            reviewedByUserId: reviewerId,
            reviewedAt: now,
            reviewNote: input.reviewNote,
          },
        },
        { new: true },
      ).lean<CorrectionRow | null>();
      if (!updated) throw notFound("Correction request", id);
      await deps.audit.recordStandalone({
        action: "correction.rejected",
        resourceType: CORRECTION_RESOURCE,
        resourceId: toId(requestId),
        resourceLabel: `${existing.resourceType} ${toId(existing.resourceId)}`,
        actor: { userId: principal.userId, role: principal.primaryRole },
        reason: input.reviewNote,
      });
      return loadDto(requestId);
    }

    const resource = await loadResource({
      resourceType: existing.resourceType,
      resourceId: toId(existing.resourceId),
    });

    if (input.applyImmediately === false) {
      const updated = await CorrectionRequestModel.findByIdAndUpdate(
        requestId,
        {
          $set: {
            status: "approved",
            reviewedByUserId: reviewerId,
            reviewedAt: now,
            reviewNote: input.reviewNote,
          },
        },
        { new: true },
      ).lean<CorrectionRow | null>();
      if (!updated) throw notFound("Correction request", id);
      await deps.audit.recordStandalone({
        action: "correction.approved",
        resourceType: CORRECTION_RESOURCE,
        resourceId: toId(requestId),
        resourceLabel: `${existing.resourceType} ${toId(existing.resourceId)}`,
        actor: { userId: principal.userId, role: principal.primaryRole },
        reason: input.reviewNote,
        changes: [{ field: "applied", before: false, after: false }],
      });
      return loadDto(requestId);
    }

    const proposedStatus = existing.proposedValue.status;
    const proposedMarks = existing.proposedValue.marks ?? null;

    await withTransaction(
      deps.mongo,
      async (session) => {
        const sessionOption = { session: session ?? undefined };

        if (existing.resourceType === "attendance_record") {
          const record = await AttendanceRecordModel.findById(existing.resourceId)
            .session(session)
            .lean();
          if (!record) throw notFound("Attendance record", toId(existing.resourceId));

          await AttendanceRecordModel.updateOne(
            { _id: existing.resourceId },
            {
              $set: {
                status: proposedStatus,
                correctedAt: now,
                correctedByUserId: reviewerId,
                correctionReason: existing.reason,
              },
              // `version` is the optimistic-concurrency counter clients echo back;
              // a correction must invalidate any grid loaded before it.
              $inc: { correctionCount: 1, version: 1 },
            },
            sessionOption,
          );

          // The session carries a denormalised count snapshot for list screens; a
          // correction that changed the mark would otherwise leave the badge stale.
          const buckets = await AttendanceRecordModel.aggregate<{ _id: string; count: number }>([
            { $match: { sessionId: record.sessionId } },
            { $group: { _id: "$status", count: { $sum: 1 } } },
          ]).session(session);
          const counts = { present: 0, absent: 0, late: 0, excused: 0 } as Record<string, number>;
          for (const bucket of buckets) {
            if (bucket._id in counts) counts[bucket._id] = bucket.count;
          }
          const total =
            counts["present"] + counts["absent"] + counts["late"] + counts["excused"];
          await AttendanceSessionModel.updateOne(
            { _id: record.sessionId },
            {
              $set: {
                "counts.present": counts["present"],
                "counts.absent": counts["absent"],
                "counts.late": counts["late"],
                "counts.excused": counts["excused"],
                "counts.total": total,
                updatedBy: reviewerId,
              },
            },
            sessionOption,
          );
        } else {
          const result = await AssessmentResultModel.findById(existing.resourceId)
            .session(session)
            .lean();
          if (!result) throw notFound("Assessment result", toId(existing.resourceId));
          const definition = await AssessmentDefinitionModel.findById(result.assessmentId)
            .session(session)
            .lean();

          await AssessmentResultModel.updateOne(
            { _id: existing.resourceId },
            {
              $set: {
                status: proposedStatus,
                marks: proposedMarks,
                lastCorrectionReason: existing.reason,
                updatedBy: reviewerId,
                ...(proposedStatus === "graded"
                  ? { gradedAt: result.gradedAt ?? now, gradedByUserId: result.gradedByUserId ?? reviewerId }
                  : {}),
              },
              $inc: { revisionCount: 1, version: 1 },
            },
            sessionOption,
          );

          /**
           * An academic record, not a governance log: this survives whatever happens to
           * the audit log's retention window, which is why it is written here as well.
           *
           * The payload is declared as the model's field type rather than inferred,
           * because a field named `at` collides with `Array.prototype.at` when
           * TypeScript infers the type of an inline array literal — producing a
           * misleading overload error rather than a real one.
           */
          const revision: AssessmentRevisionFields = {
            resultId: new Types.ObjectId(toId(existing.resourceId)),
            assessmentId: new Types.ObjectId(toId(result.assessmentId)),
            studentUserId: new Types.ObjectId(toId(result.studentUserId)),
            courseOfferingId: new Types.ObjectId(toId(result.courseOfferingId)),
            previousStatus: result.status,
            previousMarks: result.marks,
            newStatus: proposedStatus as AssessmentRevisionFields["newStatus"],
            newMarks: proposedMarks,
            reason: existing.reason,
            changedByUserId: new Types.ObjectId(reviewerId),
            wasPublished: result.publishedAt !== null,
            at: now,
          };
          // A null session means "run without a transaction"; Mongoose expects
          // `undefined` for that, and its overload rejects null outright.
          await AssessmentRevisionModel.create(
            [revision],
            sessionOption.session ? sessionOption : undefined,
          );

          // Regenerating `resultsVersion` invalidates any marks grid a faculty member
          // loaded before this correction, so the next save cannot silently overwrite
          // the corrected value.
          if (definition) {
            await AssessmentDefinitionModel.updateOne(
              { _id: result.assessmentId },
              { $set: { resultsVersion: newResultsVersion(), updatedBy: reviewerId } },
              sessionOption,
            );
          }
        }

        await CorrectionRequestModel.updateOne(
          { _id: requestId },
          {
            $set: {
              status: "approved",
              reviewedByUserId: reviewerId,
              reviewedAt: now,
              reviewNote: input.reviewNote,
              appliedAt: now,
            },
          },
          sessionOption,
        );

        // Audit inside the transaction: the decision and the change commit together.
        await deps.audit.record({
          action: "correction.approved",
          resourceType: CORRECTION_RESOURCE,
          resourceId: toId(requestId),
          resourceLabel: `${existing.resourceType} ${toId(existing.resourceId)}`,
          actor: { userId: principal.userId, role: principal.primaryRole },
          reason: input.reviewNote,
          changes: [
            { field: "currentStatus", before: existing.currentValue.status, after: proposedStatus },
            { field: "currentMarks", before: existing.currentValue.marks, after: proposedMarks },
          ],
          session,
        });
      },
      { logger, label: "corrections.review" },
    );

    await invalidateAfterChange({
      studentUserId: resource.studentUserId,
      courseOfferingId: resource.courseOfferingId,
      assessmentId: resource.assessmentId,
    });

    return loadDto(requestId);
  }

  async function withdraw(
    id: string,
    reason: string,
    principal: AuthenticatedPrincipal,
  ): Promise<CorrectionRequestDto> {
    const requestId = oid(id);
    if (!requestId) throw notFound("Correction request", id);
    const existing = await CorrectionRequestModel.findById(requestId).lean<CorrectionRow | null>();
    if (!existing) throw notFound("Correction request", id);
    if (existing.status !== "pending") {
      throw invalidStateTransition(`This request has already been ${existing.status}`);
    }
    // Only the person who raised it may withdraw it; a reviewer rejects instead, so
    // that the decision is recorded against their name.
    if (toId(existing.requestedByUserId) !== principal.userId && !canReview(principal)) {
      throw scopeDenied();
    }

    const updated = await CorrectionRequestModel.findByIdAndUpdate(
      requestId,
      { $set: { status: "withdrawn", reviewNote: reason, reviewedAt: new Date() } },
      { new: true },
    ).lean<CorrectionRow | null>();
    if (!updated) throw notFound("Correction request", id);

    await deps.audit.recordStandalone({
      action: "correction.withdrawn",
      resourceType: CORRECTION_RESOURCE,
      resourceId: toId(requestId),
      resourceLabel: `${existing.resourceType} ${toId(existing.resourceId)}`,
      actor: { userId: principal.userId, role: principal.primaryRole },
      reason,
    });

    return loadDto(requestId);
  }

  logger.debug({ module: "corrections" }, "corrections service initialised");

  return { request, list, review, withdraw };
}

/** Re-exported so the route module builds pagination metadata identically. */
export { buildPaginationMeta };
