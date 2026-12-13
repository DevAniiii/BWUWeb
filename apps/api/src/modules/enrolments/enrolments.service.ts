import { Types, type ClientSession, type QueryFilter, type PipelineStage } from "mongoose";

import {
  hasPermission,
  type CreateEnrolmentsRequest,
  type DropEnrolmentsRequest,
  type EnrolmentDto,
  type EnrolmentMutationResult,
  type ListEnrolmentsQuery,
  type UserRefDto,
} from "@ams/contracts";

import {
  CACHE_GROUPS,
  assessmentDomains,
  attendanceDomains,
  dashboardDomains,
  userDomains,
} from "../../infra/cache/domains.js";
import { COLLECTIONS } from "../../infra/db/schema-conventions.js";
import { notFound, recordLocked, referentialIntegrity } from "../../infra/errors/app-error.js";
import { withTransaction } from "../../infra/mongo.js";
import { requireIso, toId } from "../../infra/serialisation.js";
import type { Deps } from "../module-deps.js";
import { CourseOfferingModel } from "../courses/course-offering.model.js";
import { FacultyAssignmentModel } from "../assignments/faculty-assignment.model.js";
import { StudentProfileModel } from "../users/student-profile.model.js";
import { EnrolmentModel, type EnrolmentFields } from "./enrolment.model.js";
import type { AuthenticatedPrincipal } from "../../types/express.js";

/**
 * Enrolment service.
 *
 * This is the only writer of `course_offerings.enrolledCount`. That counter is a
 * denormalised convenience for list screens; the source of truth is always the
 * `enrolments` collection, which is why `reconcileEnrolledCount` exists for the
 * seeder and a maintenance job to repair drift.
 *
 * Bulk enrolment deliberately does **not** probe for existing enrolments before
 * inserting. It writes with `ordered: false` and classifies the duplicate-key
 * write errors the unique index returns, because a probe-then-insert sequence
 * loses the race between two registrars working through the same section.
 *
 * Dropping is refused once attendance or published results exist. Published marks
 * are an academic statement that a student has already seen; withdrawing the
 * enrolment underneath them would silently remove a record the institution has
 * already stood behind.
 */

export interface EnrolmentListResult {
  readonly items: EnrolmentDto[];
  readonly total: number;
}

export interface EnrolmentDropResult {
  readonly dropped: number;
  /** Enrolments that were already dropped or completed and were left untouched. */
  readonly unchanged: number;
}

export interface EnrolmentsService {
  enrol(input: CreateEnrolmentsRequest, actorUserId: string | null): Promise<EnrolmentMutationResult>;
  drop(input: DropEnrolmentsRequest, actorUserId: string | null): Promise<EnrolmentDropResult>;
  list(query: ListEnrolmentsQuery, principal: AuthenticatedPrincipal): Promise<EnrolmentListResult>;
  reconcileEnrolledCount(offeringId: string): Promise<number>;
}

function withSession<T extends object>(
  session: ClientSession | null,
  options: T,
): T & { session?: ClientSession } {
  return session ? { ...options, session } : options;
}

interface StudentPlacement {
  readonly userId: Types.ObjectId;
  readonly sectionId: Types.ObjectId;
  readonly programmeId: Types.ObjectId;
  readonly batchId: Types.ObjectId;
}

interface EnrolmentListRow {
  readonly _id: Types.ObjectId;
  readonly studentUserId: Types.ObjectId;
  readonly courseOfferingId: Types.ObjectId;
  readonly status: string;
  readonly enrolledAt: Date;
  readonly droppedAt?: Date | null;
  readonly dropReason?: string | null;
  readonly createdAt?: Date;
  readonly updatedAt?: Date;
  readonly enrollmentNumber?: string | null;
  readonly studentName?: string | null;
  readonly studentSectionName?: string | null;
  readonly courseCode?: string | null;
  readonly courseTitle?: string | null;
  readonly termName?: string | null;
  readonly offeringSectionName?: string | null;
  readonly enrolledByUser?: { name?: string; email?: string; photoUrl?: string } | null;
  readonly enrolledBy?: Types.ObjectId | null;
}

interface BulkWriteErrorLike {
  readonly index?: number;
  readonly code?: number;
  readonly errmsg?: string;
  readonly err?: { index?: number; code?: number; errmsg?: string };
}

export function createEnrolmentsService(deps: Deps): EnrolmentsService {
  const { logger, mongo } = deps;

  const offeringKey = (offeringId: string, studentUserId: string): string =>
    `${offeringId}:${studentUserId}`;

  function invalidationPlan(offeringIds: readonly string[], studentUserIds: readonly string[]) {
    const domains: Array<{ group: (typeof CACHE_GROUPS)[keyof typeof CACHE_GROUPS]; domain: string }> = [];
    for (const offeringId of offeringIds) {
      domains.push(
        { group: CACHE_GROUPS.attendance, domain: attendanceDomains.reportForOffering(offeringId) },
        { group: CACHE_GROUPS.attendance, domain: attendanceDomains.sessionsForOffering(offeringId) },
        { group: CACHE_GROUPS.assessments, domain: assessmentDomains.listForOffering(offeringId) },
        { group: CACHE_GROUPS.users, domain: userDomains.roster(offeringId) },
      );
    }
    for (const studentUserId of studentUserIds) {
      domains.push({ group: CACHE_GROUPS.dashboards, domain: dashboardDomains.student(studentUserId) });
    }
    return {
      groups: [CACHE_GROUPS.attendance, CACHE_GROUPS.assessments, CACHE_GROUPS.academicStructure],
      domains,
    };
  }

  // ————————————————————————— Enrol —————————————————————————

  /**
   * Resolves the students that should be enrolled.
   *
   * Whole-section enrolment uses the `{ sectionId: 1, status: 1 }` index on
   * `student_profiles`; explicit identifiers are resolved with one `$in` query and
   * any identifier without an active profile is reported back as skipped rather
   * than failing the whole batch.
   */
  async function resolveTargets(
    input: CreateEnrolmentsRequest,
    offeringSectionId: Types.ObjectId,
    skipped: Array<{ studentUserId: string; reason: string }>,
  ): Promise<StudentPlacement[]> {
    if (input.enrollWholeSection) {
      const profiles = await StudentProfileModel.find({ sectionId: offeringSectionId, status: "active" })
        .select("userId sectionId programmeId batchId")
        .lean();
      return profiles.map((profile) => ({
        userId: profile.userId,
        sectionId: profile.sectionId,
        programmeId: profile.programmeId,
        batchId: profile.batchId,
      }));
    }

    // De-duplicated so a repeated identifier cannot inflate the reported total.
    const requested = [...new Set(input.studentUserIds ?? [])];
    const profiles = await StudentProfileModel.find({
      userId: { $in: requested.map((id) => new Types.ObjectId(id)) },
      status: "active",
    })
      .select("userId sectionId programmeId batchId")
      .lean();

    const byUser = new Map<string, StudentPlacement>();
    for (const profile of profiles) {
      byUser.set(toId(profile.userId), {
        userId: profile.userId,
        sectionId: profile.sectionId,
        programmeId: profile.programmeId,
        batchId: profile.batchId,
      });
    }

    const targets: StudentPlacement[] = [];
    for (const id of requested) {
      const placement = byUser.get(id);
      if (!placement) {
        skipped.push({ studentUserId: id, reason: "No active student profile was found for this account" });
        continue;
      }
      targets.push(placement);
    }
    return targets;
  }

  async function enrol(
    input: CreateEnrolmentsRequest,
    actorUserId: string | null,
  ): Promise<EnrolmentMutationResult> {
    const result = await withTransaction(
      mongo,
      async (session) => {
        const offering = await CourseOfferingModel.findById(input.courseOfferingId)
          .select("sectionId termId programmeId batchId status")
          .lean();
        if (!offering) throw referentialIntegrity("The selected course offering does not exist");
        if (offering.status !== "active") {
          throw referentialIntegrity("The selected course offering has been archived");
        }

        const skipped: Array<{ studentUserId: string; reason: string }> = [];
        const targets = await resolveTargets(input, offering.sectionId, skipped);

        const now = new Date();
        const documents = targets.map((placement) => ({
          courseOfferingId: offering._id,
          studentUserId: placement.userId,
          // Taken from the student's own profile, so the denormalised placement
          // reflects where the student actually is rather than where the offering
          // assumed they were.
          sectionId: placement.sectionId,
          termId: offering.termId,
          programmeId: placement.programmeId,
          batchId: placement.batchId,
          status: "active" as const,
          enrolledAt: now,
          enrolledBy: actorUserId ? new Types.ObjectId(actorUserId) : null,
        }));

        let created = 0;
        let alreadyEnrolled = 0;

        if (documents.length > 0) {
          try {
            const inserted = await EnrolmentModel.insertMany(
              documents,
              withSession(session, { ordered: false }),
            );
            created = inserted.length;
          } catch (error) {
            const bulk = error as {
              writeErrors?: BulkWriteErrorLike[];
              insertedDocs?: unknown[];
              result?: { insertedCount?: number };
            };
            // A genuine infrastructure failure must abort the transaction; only a
            // bulk result carrying per-document write errors is a partial success.
            if (!bulk.writeErrors) throw error;

            for (const writeError of bulk.writeErrors) {
              const index = writeError.index ?? writeError.err?.index ?? -1;
              const code = writeError.code ?? writeError.err?.code;
              if (code === 11000 || code === 11001) {
                alreadyEnrolled += 1;
                continue;
              }
              const studentUserId = index >= 0 ? toId(documents[index]?.studentUserId) : "";
              skipped.push({
                studentUserId,
                reason: writeError.errmsg ?? writeError.err?.errmsg ?? "The enrolment could not be created",
              });
            }

            created =
              bulk.result?.insertedCount ??
              bulk.insertedDocs?.length ??
              Math.max(0, documents.length - bulk.writeErrors.length);
          }

          if (created > 0) {
            // The counter is advanced by what was actually created, never by the
            // number requested.
            await CourseOfferingModel.updateOne(
              { _id: offering._id },
              { $inc: { enrolledCount: created } },
              withSession(session, {}),
            );
          }
        }

        await deps.audit.record({
          action: "enrolment.created",
          resourceType: "course_offering",
          resourceId: toId(offering._id),
          actor: { userId: actorUserId },
          changes: [
            { field: "created", before: null, after: created },
            { field: "alreadyEnrolled", before: null, after: alreadyEnrolled },
            { field: "skipped", before: null, after: skipped.length },
          ],
          session,
        });

        return {
          created,
          alreadyEnrolled,
          skipped,
          total: created + alreadyEnrolled + skipped.length,
        };
      },
      { logger, label: "enrolments.enrol" },
    );

    await deps.cache.invalidate(
      invalidationPlan([input.courseOfferingId], result.skipped.map((entry) => entry.studentUserId)),
    );
    return result;
  }

  // ————————————————————————— Drop —————————————————————————

  /**
   * Finds the enrolments that are locked because academic records already exist.
   *
   * Two grouped aggregations cover the whole batch: one over `attendance_records`
   * (`{ courseOfferingId: 1, studentUserId: 1 }`) and one that joins
   * `assessment_results` to its definition and keeps only published assessments.
   * Checking per enrolment would be the N+1 pattern on the most sensitive path in
   * the product.
   */
  async function findLockedKeys(
    enrolments: ReadonlyArray<{ courseOfferingId: Types.ObjectId; studentUserId: Types.ObjectId }>,
  ): Promise<Set<string>> {
    const locked = new Set<string>();
    if (enrolments.length === 0) return locked;

    const offeringIds = [...new Set(enrolments.map((entry) => toId(entry.courseOfferingId)))].map(
      (id) => new Types.ObjectId(id),
    );
    const studentIds = [...new Set(enrolments.map((entry) => toId(entry.studentUserId)))].map(
      (id) => new Types.ObjectId(id),
    );

    const pairMatch = { courseOfferingId: { $in: offeringIds }, studentUserId: { $in: studentIds } };

    const attendance = mongo.connection.collection(COLLECTIONS.attendanceRecords);
    const attendanceRows = await attendance
      .aggregate<{ _id: { offering: Types.ObjectId; student: Types.ObjectId } }>([
        { $match: pairMatch },
        { $group: { _id: { offering: "$courseOfferingId", student: "$studentUserId" } } },
      ])
      .toArray();
    for (const row of attendanceRows) {
      locked.add(offeringKey(toId(row._id.offering), toId(row._id.student)));
    }

    const results = mongo.connection.collection(COLLECTIONS.assessmentResults);
    const resultRows = await results
      .aggregate<{ _id: { offering: Types.ObjectId; student: Types.ObjectId } }>([
        { $match: pairMatch },
        {
          $lookup: {
            from: COLLECTIONS.assessmentDefinitions,
            localField: "assessmentId",
            foreignField: "_id",
            as: "definition",
          },
        },
        { $unwind: "$definition" },
        { $match: { "definition.state": "published" } },
        { $group: { _id: { offering: "$courseOfferingId", student: "$studentUserId" } } },
      ])
      .toArray();
    for (const row of resultRows) {
      locked.add(offeringKey(toId(row._id.offering), toId(row._id.student)));
    }

    return locked;
  }

  async function drop(
    input: DropEnrolmentsRequest,
    actorUserId: string | null,
  ): Promise<EnrolmentDropResult> {
    const result = await withTransaction(
      mongo,
      async (session) => {
        const ids = input.enrolmentIds.map((id) => new Types.ObjectId(id));
        const enrolments = await EnrolmentModel.find({ _id: { $in: ids } })
          .select("courseOfferingId studentUserId status")
          .lean();
        if (enrolments.length === 0) throw notFound("Enrolment", input.enrolmentIds.join(", "));

        const active = enrolments.filter((entry) => entry.status === "active");
        const locked = await findLockedKeys(active);
        const lockedEnrolments = active.filter((entry) =>
          locked.has(offeringKey(toId(entry.courseOfferingId), toId(entry.studentUserId))),
        );
        if (lockedEnrolments.length > 0) {
          throw recordLocked(
            `${lockedEnrolments.length} enrolment(s) cannot be dropped: attendance has been recorded or ` +
              "results for a published assessment already exist. Published academic results cannot be " +
              "withdrawn — raise a correction request instead.",
            {
              enrolmentIds: lockedEnrolments.map((entry) => toId(entry._id)),
              studentUserIds: lockedEnrolments.map((entry) => toId(entry.studentUserId)),
            },
          );
        }

        const now = new Date();
        const patch = {
          status: "dropped" as const,
          droppedAt: now,
          droppedBy: actorUserId ? new Types.ObjectId(actorUserId) : null,
          dropReason: input.reason,
        };

        let dropped = 0;
        if (active.length > 0) {
          /**
           * Grouped by offering so the counter is decremented by exactly the number
           * of rows this call changed. Decrementing by the number *requested* would
           * drift whenever a concurrent request dropped one first.
           */
          const perOffering = new Map<string, Types.ObjectId[]>();
          for (const entry of active) {
            const key = toId(entry.courseOfferingId);
            const list = perOffering.get(key) ?? [];
            list.push(entry._id);
            perOffering.set(key, list);
          }

          for (const [offeringId, enrolmentIds] of perOffering) {
            const update = await EnrolmentModel.updateMany(
              { _id: { $in: enrolmentIds }, status: "active" },
              { $set: patch },
              withSession(session, {}),
            );
            dropped += update.modifiedCount;
            if (update.modifiedCount > 0) {
              await CourseOfferingModel.updateOne(
                { _id: new Types.ObjectId(offeringId) },
                { $inc: { enrolledCount: -update.modifiedCount } },
                withSession(session, {}),
              );
            }
          }
        }

        if (dropped > 0) {
          await deps.audit.record({
            action: "enrolment.dropped",
            resourceType: "enrolment",
            resourceId: null,
            actor: { userId: actorUserId },
            reason: input.reason,
            changes: [{ field: "dropped", before: null, after: dropped }],
            session,
          });
        }

        return {
          dropped,
          unchanged: enrolments.length - dropped,
          offeringIds: [...new Set(enrolments.map((entry) => toId(entry.courseOfferingId)))],
          studentUserIds: [...new Set(enrolments.map((entry) => toId(entry.studentUserId)))],
        };
      },
      { logger, label: "enrolments.drop" },
    );

    await deps.cache.invalidate(invalidationPlan(result.offeringIds, result.studentUserIds));
    return { dropped: result.dropped, unchanged: result.unchanged };
  }

  // ————————————————————————— List —————————————————————————

  function listPipeline(
    match: QueryFilter<EnrolmentFields>,
    skip: number,
    limit: number,
  ): PipelineStage[] {
    const pipeline: PipelineStage[] = [
      { $match: match },
      { $sort: { enrolledAt: -1 } },
    ];
    if (skip > 0) pipeline.push({ $skip: skip });
    if (limit > 0) pipeline.push({ $limit: limit });
    pipeline.push(
      {
        $lookup: {
          from: COLLECTIONS.studentProfiles,
          localField: "studentUserId",
          foreignField: "userId",
          as: "student",
        },
      },
      { $unwind: { path: "$student", preserveNullAndEmptyArrays: true } },
      {
        $lookup: {
          from: COLLECTIONS.sections,
          localField: "sectionId",
          foreignField: "_id",
          as: "studentSection",
        },
      },
      { $unwind: { path: "$studentSection", preserveNullAndEmptyArrays: true } },
      {
        $lookup: {
          from: COLLECTIONS.courseOfferings,
          localField: "courseOfferingId",
          foreignField: "_id",
          as: "offering",
        },
      },
      { $unwind: { path: "$offering", preserveNullAndEmptyArrays: true } },
      {
        $lookup: {
          from: COLLECTIONS.courses,
          localField: "offering.courseId",
          foreignField: "_id",
          as: "course",
        },
      },
      { $unwind: { path: "$course", preserveNullAndEmptyArrays: true } },
      {
        $lookup: {
          from: COLLECTIONS.academicTerms,
          localField: "offering.termId",
          foreignField: "_id",
          as: "term",
        },
      },
      { $unwind: { path: "$term", preserveNullAndEmptyArrays: true } },
      {
        $lookup: {
          from: COLLECTIONS.sections,
          localField: "offering.sectionId",
          foreignField: "_id",
          as: "offeringSection",
        },
      },
      { $unwind: { path: "$offeringSection", preserveNullAndEmptyArrays: true } },
      {
        $lookup: {
          from: COLLECTIONS.users,
          localField: "enrolledBy",
          foreignField: "_id",
          as: "enrolledByUser",
        },
      },
      { $unwind: { path: "$enrolledByUser", preserveNullAndEmptyArrays: true } },
      {
        $project: {
          studentUserId: 1,
          courseOfferingId: 1,
          status: 1,
          enrolledAt: 1,
          droppedAt: 1,
          dropReason: 1,
          createdAt: 1,
          updatedAt: 1,
          enrolledBy: 1,
          enrollmentNumber: "$student.enrollmentNumber",
          studentName: "$student.fullName",
          studentSectionName: "$studentSection.name",
          courseCode: "$course.code",
          courseTitle: "$course.title",
          termName: "$term.name",
          offeringSectionName: "$offeringSection.name",
          enrolledByUser: 1,
        },
      },
    );
    return pipeline;
  }

  function serialiseRow(row: EnrolmentListRow): EnrolmentDto {
    const enrolledBy: UserRefDto | null =
      row.enrolledBy && row.enrolledByUser
        ? {
            id: toId(row.enrolledBy),
            name: row.enrolledByUser.name ?? "",
            email: row.enrolledByUser.email ?? null,
            photoUrl: row.enrolledByUser.photoUrl ?? null,
          }
        : null;

    return {
      id: toId(row._id),
      student: {
        id: toId(row.studentUserId),
        enrollmentNumber: row.enrollmentNumber ?? "",
        fullName: row.studentName ?? "",
        sectionName: row.studentSectionName ?? null,
      },
      offering: {
        id: toId(row.courseOfferingId),
        courseCode: row.courseCode ?? "",
        courseTitle: row.courseTitle ?? "",
        termName: row.termName ?? "",
        sectionName: row.offeringSectionName ?? "",
      },
      status: row.status as EnrolmentDto["status"],
      enrolledAt: requireIso(row.enrolledAt),
      enrolledBy,
      droppedAt: row.droppedAt ? requireIso(row.droppedAt) : null,
      dropReason: row.dropReason ?? null,
      createdAt: requireIso(row.createdAt),
      updatedAt: requireIso(row.updatedAt),
    };
  }

  async function list(
    query: ListEnrolmentsQuery,
    principal: AuthenticatedPrincipal,
  ): Promise<EnrolmentListResult> {
    const match: Record<string, unknown> = {};
    if (query.courseOfferingId) match["courseOfferingId"] = new Types.ObjectId(query.courseOfferingId);
    if (query.studentUserId) match["studentUserId"] = new Types.ObjectId(query.studentUserId);
    if (query.programmeId) match["programmeId"] = new Types.ObjectId(query.programmeId);
    if (query.sectionId) match["sectionId"] = new Types.ObjectId(query.sectionId);
    if (query.termId) match["termId"] = new Types.ObjectId(query.termId);
    if (query.status) match["status"] = query.status;

    /**
     * A faculty member who may read enrolments but not manage them sees only the
     * offerings they teach. This is a scope rule separate from the route's
     * permission check: `enrolment:read` answers "may you read enrolments at all?",
     * this answers "…of which offerings?".
     */
    if (!hasPermission(principal.permissions, "enrolment:manage")) {
      const assignments = await FacultyAssignmentModel.find({
        facultyUserId: new Types.ObjectId(principal.userId),
        isActive: true,
      })
        .select("courseOfferingId")
        .lean();
      const allowed = new Set(assignments.map((row) => toId(row.courseOfferingId)));
      const requested = query.courseOfferingId ? [query.courseOfferingId] : [...allowed];
      match["courseOfferingId"] = {
        $in: requested.filter((id) => allowed.has(id)).map((id) => new Types.ObjectId(id)),
      };
    }

    const skip = (query.page - 1) * query.pageSize;
    const [rows, total] = await Promise.all([
      EnrolmentModel.aggregate<EnrolmentListRow>(listPipeline(match, skip, query.pageSize)),
      EnrolmentModel.countDocuments(match),
    ]);

    return { items: rows.map(serialiseRow), total };
  }

  // ————————————————————————— Reconciliation —————————————————————————

  /**
   * Recomputes `enrolledCount` from the enrolments collection.
   *
   * Exposed for the seeder and a maintenance job: the counter is only ever moved
   * transactionally alongside the enrolment it reflects, but a crash between the
   * two (or a manual database edit) can leave it adrift, and this is the repair.
   */
  async function reconcileEnrolledCount(offeringId: string): Promise<number> {
    const offering = new Types.ObjectId(offeringId);
    // Served by `{ courseOfferingId: 1, status: 1 }`.
    const active = await EnrolmentModel.countDocuments({ courseOfferingId: offering, status: "active" });
    await CourseOfferingModel.updateOne(
      { _id: offering },
      { $set: { enrolledCount: active } },
    );
    return active;
  }

  return { enrol, drop, list, reconcileEnrolledCount };
}
