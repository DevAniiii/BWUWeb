import type { PipelineStage } from "mongoose";
import { Types, type ClientSession, type QueryFilter } from "mongoose";

import {
  FACULTY_ASSIGNMENT_ROLE_LABELS,
  type CreateFacultyAssignmentRequest,
  type EndFacultyAssignmentRequest,
  type FacultyAssignmentDto,
  type FacultyAssignmentRole,
  type ListFacultyAssignmentsQuery,
  type NamedRefDto,
  type UserRefDto,
} from "@ams/contracts";

import { CACHE_GROUPS } from "../../infra/cache/domains.js";
import { COLLECTIONS } from "../../infra/db/schema-conventions.js";
import {
  conflict,
  invalidStateTransition,
  notFound,
  referentialIntegrity,
} from "../../infra/errors/app-error.js";
import { withTransaction } from "../../infra/mongo.js";
import { requireIso, toId, toNamedRef } from "../../infra/serialisation.js";
import { diffFields } from "../audit/audit.service.js";
import type { Deps } from "../module-deps.js";
import { CourseOfferingModel } from "../courses/course-offering.model.js";
import { loadActiveFacultyProfile } from "../courses/courses.service.js";
import { FacultyAssignmentModel, type FacultyAssignmentFields } from "./faculty-assignment.model.js";

/**
 * Faculty assignment service.
 *
 * Assigning a teacher to an offering is a governance act, not a column update: it
 * decides who may record attendance and publish marks. Two rules follow from that
 * and are enforced here rather than at the route:
 *
 *  - **One active holder per role.** Replacing an instructor ends the previous
 *    assignment and creates a new one inside a single transaction, so there is
 *    never a moment with two active primaries or none.
 *  - **Both halves are audited.** The audit entry for the ended assignment names
 *    the replacement reason, which is what makes "why did this change mid-term?"
 *    answerable.
 */

export interface FacultyAssignmentListResult {
  readonly items: FacultyAssignmentDto[];
  readonly total: number;
}

export interface AssignmentsService {
  assign(input: CreateFacultyAssignmentRequest, actorUserId: string | null): Promise<FacultyAssignmentDto>;
  end(
    assignmentId: string,
    input: EndFacultyAssignmentRequest,
    actorUserId: string | null,
  ): Promise<FacultyAssignmentDto>;
  list(query: ListFacultyAssignmentsQuery): Promise<FacultyAssignmentListResult>;
  /** True when the caller is an active instructor on the offering. */
  isActiveInstructor(offeringId: string, userId: string): Promise<boolean>;
}

function withSession<T extends object>(
  session: ClientSession | null,
  options: T,
): T & { session?: ClientSession } {
  return session ? { ...options, session } : options;
}

interface AssignmentListRow {
  readonly _id: Types.ObjectId;
  readonly courseOfferingId: Types.ObjectId;
  readonly facultyUserId: Types.ObjectId;
  readonly departmentId: Types.ObjectId;
  readonly role: string;
  readonly assignedAt: Date;
  readonly assignedBy?: Types.ObjectId | null;
  readonly isActive: boolean;
  readonly createdAt?: Date;
  readonly courseCode?: string | null;
  readonly courseTitle?: string | null;
  readonly termName?: string | null;
  readonly sectionName?: string | null;
  readonly facultyName?: string | null;
  readonly facultyEmail?: string | null;
  readonly facultyPhotoUrl?: string | null;
  readonly department?: { code?: string; name?: string } | null;
  readonly assignedByUser?: { name?: string; email?: string; photoUrl?: string } | null;
}

export function createAssignmentsService(deps: Deps): AssignmentsService {
  const { logger, mongo } = deps;

  /** Role-specific wording; a generic message would not say what is already held. */
  function conflictMessage(role: FacultyAssignmentRole): string {
    return role === "primary"
      ? "This offering already has a primary instructor"
      : "This offering already has a co-instructor";
  }

  /** Assignment changes alter who may write attendance and marks, so everything derived is dropped. */
  function invalidationPlan() {
    return {
      groups: [
        CACHE_GROUPS.attendance,
        CACHE_GROUPS.assessments,
        CACHE_GROUPS.dashboards,
        CACHE_GROUPS.users,
      ],
    };
  }

  async function assign(
    input: CreateFacultyAssignmentRequest,
    actorUserId: string | null,
  ): Promise<FacultyAssignmentDto> {
    const createdId = await withTransaction(
      mongo,
      async (session) => {
        const offering = await CourseOfferingModel.findById(input.courseOfferingId)
          .select("courseId status")
          .lean();
        if (!offering) throw referentialIntegrity("The selected course offering does not exist");
        if (offering.status !== "active") {
          throw referentialIntegrity("The selected course offering has been archived");
        }

        const profile = await loadActiveFacultyProfile(deps, input.facultyUserId);
        if (!profile) {
          throw referentialIntegrity("The selected faculty member does not have an active faculty profile");
        }

        // Served by the partial unique index `{ courseOfferingId: 1, role: 1 }`
        // filtered on `isActive: true`, so at most one row can match.
        const existing = await FacultyAssignmentModel.findOne({
          courseOfferingId: new Types.ObjectId(input.courseOfferingId),
          role: input.role,
          isActive: true,
        }).lean();

        if (existing) {
          if (toId(existing.facultyUserId) === input.facultyUserId) {
            throw conflict(
              `${profile.fullName ?? "This faculty member"} already holds the ${FACULTY_ASSIGNMENT_ROLE_LABELS[input.role].toLowerCase()} role on this offering`,
            );
          }
          if (!input.replaceExisting) {
            throw conflict(conflictMessage(input.role));
          }

          const endedPatch = {
            isActive: false,
            endedAt: new Date(),
            endedBy: actorUserId ? new Types.ObjectId(actorUserId) : null,
            endReason: "replaced",
          };
          await FacultyAssignmentModel.updateOne(
            { _id: existing._id },
            { $set: endedPatch },
            withSession(session, {}),
          );

          await deps.audit.record({
            action: "faculty_assignment.ended",
            resourceType: "faculty_assignment",
            resourceId: toId(existing._id),
            actor: { userId: actorUserId },
            reason: "replaced",
            changes: diffFields(existing as unknown as Record<string, unknown>, endedPatch),
            session,
          });
        }

        const document = {
          courseOfferingId: new Types.ObjectId(input.courseOfferingId),
          facultyUserId: new Types.ObjectId(input.facultyUserId),
          departmentId: profile.departmentId,
          role: input.role,
          assignedAt: new Date(),
          assignedBy: actorUserId ? new Types.ObjectId(actorUserId) : null,
          isActive: true,
        };

        let created: { _id: unknown };
        try {
          created = session
            ? ((await FacultyAssignmentModel.create([document], { session }))[0])
            : (await FacultyAssignmentModel.create(document));
        } catch (error) {
          if ((error as { code?: number }).code === 11000) {
            throw conflict(conflictMessage(input.role));
          }
          throw error;
        }

        await deps.audit.record({
          action: "faculty_assignment.created",
          resourceType: "faculty_assignment",
          resourceId: toId(created._id),
          resourceLabel: profile.fullName ?? toId(created._id),
          actor: { userId: actorUserId },
          changes: diffFields({}, document),
          session,
        });

        return toId(created._id);
      },
      { logger, label: "assignments.assign" },
    );

    await deps.cache.invalidate(invalidationPlan());
    return loadAssignment(createdId);
  }

  async function end(
    assignmentId: string,
    input: EndFacultyAssignmentRequest,
    actorUserId: string | null,
  ): Promise<FacultyAssignmentDto> {
    await withTransaction(
      mongo,
      async (session) => {
        const before = await FacultyAssignmentModel.findById(assignmentId).lean();
        if (!before) throw notFound("Faculty assignment", assignmentId);
        if (!before.isActive) throw invalidStateTransition("This assignment has already ended");

        const patch = {
          isActive: false,
          endedAt: input.effectiveFrom ? new Date(input.effectiveFrom) : new Date(),
          endedBy: actorUserId ? new Types.ObjectId(actorUserId) : null,
          endReason: input.reason,
        };
        await FacultyAssignmentModel.updateOne(
          { _id: before._id },
          { $set: patch },
          withSession(session, {}),
        );

        await deps.audit.record({
          action: "faculty_assignment.ended",
          resourceType: "faculty_assignment",
          resourceId: assignmentId,
          actor: { userId: actorUserId },
          reason: input.reason,
          changes: diffFields(before as unknown as Record<string, unknown>, patch),
          session,
        });
      },
      { logger, label: "assignments.end" },
    );

    await deps.cache.invalidate(invalidationPlan());
    return loadAssignment(assignmentId);
  }

  async function loadAssignment(id: string): Promise<FacultyAssignmentDto> {
    const rows = await listAssignmentsByIds([id]);
    const row = rows[0];
    if (!row) throw notFound("Faculty assignment", id);
    return row;
  }

  /**
   * Resolves the display data for a set of assignments in one aggregation.
   *
   * Offering, course, term, section, faculty profile, account, department and the
   * assigning administrator are all `$lookup`-ed in a single pipeline. Populating
   * eight paths per assignment would be dozens of round trips for a list screen.
   */
  async function listAssignmentsByIds(ids: readonly string[]): Promise<FacultyAssignmentDto[]> {
    if (ids.length === 0) return [];
    const rows = await FacultyAssignmentModel.aggregate<AssignmentListRow>(buildPipeline({ _id: { $in: ids.map((id) => new Types.ObjectId(id)) } }, 0, 0));
    return rows.map(serialiseAssignmentRow);
  }

  function buildPipeline(
    match: QueryFilter<FacultyAssignmentFields>,
    skip: number,
    limit: number,
  ): PipelineStage[] {
    const pipeline: PipelineStage[] = [
      { $match: match },
      { $sort: { assignedAt: -1 } },
    ];
    if (skip > 0) pipeline.push({ $skip: skip });
    if (limit > 0) pipeline.push({ $limit: limit });

    pipeline.push(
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
          as: "section",
        },
      },
      { $unwind: { path: "$section", preserveNullAndEmptyArrays: true } },
      {
        $lookup: {
          from: COLLECTIONS.facultyProfiles,
          localField: "facultyUserId",
          foreignField: "userId",
          as: "profile",
        },
      },
      { $unwind: { path: "$profile", preserveNullAndEmptyArrays: true } },
      {
        $lookup: {
          from: COLLECTIONS.users,
          localField: "facultyUserId",
          foreignField: "_id",
          as: "account",
        },
      },
      { $unwind: { path: "$account", preserveNullAndEmptyArrays: true } },
      {
        $lookup: {
          from: COLLECTIONS.departments,
          localField: "departmentId",
          foreignField: "_id",
          as: "department",
        },
      },
      { $unwind: { path: "$department", preserveNullAndEmptyArrays: true } },
      {
        $lookup: {
          from: COLLECTIONS.users,
          localField: "assignedBy",
          foreignField: "_id",
          as: "assignedByUser",
        },
      },
      { $unwind: { path: "$assignedByUser", preserveNullAndEmptyArrays: true } },
      {
        $project: {
          courseOfferingId: 1,
          facultyUserId: 1,
          departmentId: 1,
          role: 1,
          assignedAt: 1,
          assignedBy: 1,
          isActive: 1,
          createdAt: 1,
          courseCode: "$course.code",
          courseTitle: "$course.title",
          termName: "$term.name",
          sectionName: "$section.name",
          facultyName: { $ifNull: ["$profile.fullName", "$account.name"] },
          facultyEmail: "$account.email",
          facultyPhotoUrl: { $ifNull: ["$profile.photoUrl", "$account.photoUrl"] },
          department: 1,
          assignedByUser: 1,
        },
      },
    );
    return pipeline;
  }

  function serialiseAssignmentRow(row: AssignmentListRow): FacultyAssignmentDto {
    const faculty: UserRefDto = {
      id: toId(row.facultyUserId),
      name: row.facultyName ?? "",
      email: row.facultyEmail ?? null,
      photoUrl: row.facultyPhotoUrl ?? null,
    };
    const department: NamedRefDto | null = row.department
      ? toNamedRef({ _id: row.departmentId, code: row.department.code, name: row.department.name })
      : null;
    const assignedBy: UserRefDto | null =
      row.assignedBy && row.assignedByUser
        ? {
            id: toId(row.assignedBy),
            name: row.assignedByUser.name ?? "",
            email: row.assignedByUser.email ?? null,
            photoUrl: row.assignedByUser.photoUrl ?? null,
          }
        : null;

    return {
      id: toId(row._id),
      offering: {
        id: toId(row.courseOfferingId),
        courseCode: row.courseCode ?? "",
        courseTitle: row.courseTitle ?? "",
        termName: row.termName ?? "",
        sectionName: row.sectionName ?? "",
      },
      faculty,
      facultyDepartment: department,
      role: row.role as FacultyAssignmentRole,
      assignedAt: requireIso(row.assignedAt),
      assignedBy,
      isActive: row.isActive,
      createdAt: requireIso(row.createdAt),
    };
  }

  async function list(query: ListFacultyAssignmentsQuery): Promise<FacultyAssignmentListResult> {
    const match: Record<string, unknown> = {};
    if (query.courseOfferingId) match["courseOfferingId"] = new Types.ObjectId(query.courseOfferingId);
    if (query.facultyUserId) match["facultyUserId"] = new Types.ObjectId(query.facultyUserId);
    if (query.departmentId) match["departmentId"] = new Types.ObjectId(query.departmentId);
    if (query.role) match["role"] = query.role;
    if (query.activeOnly) match["isActive"] = true;

    if (query.termId) {
      // Resolved first so the aggregation's `$match` stays on the indexed
      // `{ courseOfferingId: 1, isActive: 1 }` / `{ facultyUserId: 1, isActive: 1 }`
      // keys instead of filtering after eight `$lookup` stages.
      const offerings = await CourseOfferingModel.find({ termId: new Types.ObjectId(query.termId) })
        .select("_id")
        .lean();
      match["courseOfferingId"] = { $in: offerings.map((row) => row._id) };
    }

    const skip = (query.page - 1) * query.pageSize;
    const [rows, total] = await Promise.all([
      FacultyAssignmentModel.aggregate<AssignmentListRow>(buildPipeline(match, skip, query.pageSize)),
      FacultyAssignmentModel.countDocuments(match),
    ]);

    return { items: rows.map(serialiseAssignmentRow), total };
  }

  async function isActiveInstructor(offeringId: string, userId: string): Promise<boolean> {
    const exists = await FacultyAssignmentModel.exists({
      courseOfferingId: new Types.ObjectId(offeringId),
      facultyUserId: new Types.ObjectId(userId),
      isActive: true,
    });
    return Boolean(exists);
  }

  return { assign, end, list, isActiveInstructor };
}
