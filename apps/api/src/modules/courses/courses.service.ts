import { Types } from "mongoose";
import { type z } from "zod";

import {
  COURSE_SORT_FIELDS,
  assessmentSchemeSchema,
  type createCourseRequestSchema,
  hasPermission,
  normaliseSearchTerm,
  type updateCourseRequestSchema,
  type AssessmentScheme,
  type CourseOfferingDto,
  type CreateCourseOfferingRequest,
  type ListCourseOfferingsQuery,
  type ListCoursesQuery,
  type OfferingRoster,
  type PolicyScope,
  type RosterEntry,
  type UpdateCourseOfferingRequest,
} from "@ams/contracts";

import { CACHE_GROUPS, userDomains } from "../../infra/cache/domains.js";
import {
  duplicateRecord,
  notFound,
  referentialIntegrity,
  scopeDenied,
  validationError,
} from "../../infra/errors/app-error.js";
import { withTransaction } from "../../infra/mongo.js";
import { COLLECTIONS } from "../../infra/db/schema-conventions.js";
import { toId } from "../../infra/serialisation.js";
import { diffFields } from "../audit/audit.service.js";
import type { Deps } from "../module-deps.js";
import { AcademicTermModel, SectionModel } from "../academic/academic.model.js";
import { CourseModel } from "./course.model.js";
import { CourseOfferingModel } from "./course-offering.model.js";
import { FacultyAssignmentModel } from "../assignments/faculty-assignment.model.js";
import {
  serialiseCourse,
  serialiseCourseOffering,
  type CourseOfferingSource,
  type CourseSource,
  type OfferingInstructor,
} from "./courses.serialiser.js";
import type { AuthenticatedPrincipal } from "../../types/express.js";

/**
 * Course catalogue and course-offering service.
 *
 * The split between a course definition and an offering is the design's load-bearing
 * decision, and this service is where it is enforced: an offering is created by
 * *deriving* its programme, batch and department from the section and the course,
 * never from the request. A client that could set those fields could enrol students
 * of one programme into another programme's subject.
 *
 * Two reads are deliberately aggregation-based rather than populate-based:
 * instructors and rosters. Both are list reads that would otherwise issue one query
 * per row, which is the difference between a faculty dashboard that loads and one
 * that times out in a large term.
 */

export type CreateCourseInput = z.infer<typeof createCourseRequestSchema>;
export type UpdateCourseInput = z.infer<typeof updateCourseRequestSchema>;

export interface CourseListResult {
  readonly items: ReturnType<typeof serialiseCourse>[];
  readonly total: number;
}

export interface OfferingListResult {
  readonly items: CourseOfferingDto[];
  readonly total: number;
}

export interface SchemeResolution {
  readonly scheme: AssessmentScheme;
  readonly source: PolicyScope;
  readonly schemeId: string | null;
  readonly schemeName: string;
}

export interface CoursesService {
  listCourses(query: ListCoursesQuery): Promise<CourseListResult>;
  getCourse(id: string): Promise<ReturnType<typeof serialiseCourse>>;
  createCourse(input: CreateCourseInput, actorUserId: string | null): Promise<ReturnType<typeof serialiseCourse>>;
  updateCourse(
    id: string,
    input: UpdateCourseInput,
    actorUserId: string | null,
  ): Promise<ReturnType<typeof serialiseCourse>>;
  archiveCourse(id: string, reason: string, actorUserId: string | null): Promise<ReturnType<typeof serialiseCourse>>;

  listOfferings(query: ListCourseOfferingsQuery, principal: AuthenticatedPrincipal): Promise<OfferingListResult>;
  getOffering(id: string): Promise<CourseOfferingDto>;
  createOffering(input: CreateCourseOfferingRequest, actorUserId: string | null): Promise<CourseOfferingDto>;
  updateOffering(
    id: string,
    input: UpdateCourseOfferingRequest,
    actorUserId: string | null,
  ): Promise<CourseOfferingDto>;
  archiveOffering(id: string, reason: string, actorUserId: string | null): Promise<CourseOfferingDto>;
  getOfferingRoster(
    offeringId: string,
    principal: AuthenticatedPrincipal,
    query: { includeDropped: boolean; search?: string },
  ): Promise<OfferingRoster>;
  resolveEffectiveSchemeForOffering(offeringId: string): Promise<SchemeResolution>;
  isActiveInstructor(offeringId: string, userId: string): Promise<boolean>;
}

// ————————————————————————— Pure helpers —————————————————————————

/**
 * Resolves the assessment scheme that governs one offering.
 *
 * Precedence is offering → programme → institution, and the offering's embedded
 * override always wins because it is the most specific statement of intent and is
 * stored point-in-time (editing a scheme row later must not silently reinterpret
 * marks that were already published under the override).
 *
 * Exported as a standalone function so the precedence rule can be unit tested
 * without a database: it is pure apart from the injected settings dependency.
 */
export async function resolveEffectiveSchemeForOffering(
  deps: Pick<Deps, "settings">,
  offering: {
    readonly _id: unknown;
    readonly programmeId: unknown;
    readonly assessmentSchemeOverride?: AssessmentScheme | null;
  },
): Promise<SchemeResolution> {
  if (offering.assessmentSchemeOverride) {
    return {
      scheme: offering.assessmentSchemeOverride,
      source: "course_offering",
      schemeId: toId(offering._id),
      schemeName: "Offering override",
    };
  }

  return deps.settings.resolveAssessmentScheme({
    courseOfferingId: toId(offering._id),
    programmeId: toId(offering.programmeId),
  });
}

/** Rank used to sort instructors "most senior first" inside one offering. */
const ROLE_RANK: Record<string, number> = { primary: 0, co_faculty: 1 };

interface FacultyProfileLite {
  readonly _id: Types.ObjectId;
  readonly userId: Types.ObjectId;
  readonly departmentId: Types.ObjectId;
  readonly status: string;
  readonly employeeCode?: string;
  readonly fullName?: string;
}

/**
 * Loads an active faculty profile by user id.
 *
 * The `faculty_profiles` collection is read directly rather than through a model
 * because it is owned by the users module, which composes its own schema; this
 * service only needs three fields and must not create a second registration of the
 * same Mongoose model.
 */
export async function loadActiveFacultyProfile(
  deps: Deps,
  facultyUserId: string,
): Promise<FacultyProfileLite | null> {
  const profiles = deps.mongo.connection.collection<FacultyProfileLite>(COLLECTIONS.facultyProfiles);
  return profiles.findOne(
    { userId: new Types.ObjectId(facultyUserId), status: "active" },
    { projection: { userId: 1, departmentId: 1, status: 1, employeeCode: 1, fullName: 1 } },
  );
}

interface InstructorRow {
  readonly _id: Types.ObjectId;
  readonly courseOfferingId: Types.ObjectId;
  readonly facultyUserId: Types.ObjectId;
  readonly role: string;
  readonly assignedAt: Date;
  readonly fullName?: string | null;
  readonly email?: string | null;
  readonly photoUrl?: string | null;
}

export function createCoursesService(deps: Deps): CoursesService {
  const { logger, mongo } = deps;

  function invalidationPlan() {
    return {
      groups: [CACHE_GROUPS.attendance, CACHE_GROUPS.assessments, CACHE_GROUPS.dashboards, CACHE_GROUPS.users],
    };
  }

  // ————————————————————————— Courses —————————————————————————

  async function offeringCounts(courseIds: readonly unknown[]): Promise<Map<string, number>> {
    const counts = new Map<string, number>();
    if (courseIds.length === 0) return counts;
    // One grouping query for the whole page instead of one count per row. Served by
    // the `{ courseId: 1, termId: -1 }` index on `course_offerings` (prefix match).
    const rows = await CourseOfferingModel.aggregate<{ _id: Types.ObjectId; count: number }>([
      { $match: { courseId: { $in: courseIds }, status: "active" } },
      { $group: { _id: "$courseId", count: { $sum: 1 } } },
    ]);
    for (const row of rows) counts.set(toId(row._id), row.count);
    return counts;
  }

  async function listCourses(query: ListCoursesQuery): Promise<CourseListResult> {
    const filter: Record<string, unknown> = {};
    if (query.departmentId) filter["departmentId"] = new Types.ObjectId(query.departmentId);
    if (query.courseType) filter["courseType"] = query.courseType;
    if (query.status) filter["status"] = query.status;
    if (query.search) {
      // Served by the `course_text` index (`{ title: 'text', code: 'text' }`).
      filter["$text"] = { $search: normaliseSearchTerm(query.search) };
    }

    const sortBy = COURSE_SORT_FIELDS.includes(query.sortBy) ? query.sortBy : "code";
    const sort: Record<string, 1 | -1> = { [sortBy]: query.sortDir === "asc" ? 1 : -1 };
    const skip = (query.page - 1) * query.pageSize;

    const [docs, total] = await Promise.all([
      CourseModel.find(filter)
        .populate("departmentId", "code name")
        .sort(sort)
        .skip(skip)
        .limit(query.pageSize)
        .lean(),
      CourseModel.countDocuments(filter),
    ]);

    const counts = await offeringCounts(docs.map((doc) => doc._id));
    return {
      items: docs.map((doc) => serialiseCourse(doc as unknown as CourseSource, counts.get(toId(doc._id)) ?? 0)),
      total,
    };
  }

  async function loadCourse(id: string): Promise<Record<string, unknown>> {
    const doc = await CourseModel.findById(id).populate("departmentId", "code name").lean();
    if (!doc) throw notFound("Course", id);
    return doc as unknown as Record<string, unknown>;
  }

  async function getCourse(id: string): Promise<ReturnType<typeof serialiseCourse>> {
    const doc = await loadCourse(id);
    const counts = await offeringCounts([doc["_id"]]);
    return serialiseCourse(doc as unknown as CourseSource, counts.get(id) ?? 0);
  }

  async function createCourse(
    input: CreateCourseInput,
    actorUserId: string | null,
  ): Promise<ReturnType<typeof serialiseCourse>> {
    const department = await mongo.connection
      .collection(COLLECTIONS.departments)
      .findOne({ _id: new Types.ObjectId(input.departmentId), status: "active" }, { projection: { _id: 1 } });
    if (!department) throw referentialIntegrity("The selected department does not exist or has been archived");

    let createdId: string;
    try {
      const created = await CourseModel.create({
        code: input.code,
        title: input.title,
        description: input.description ?? null,
        departmentId: new Types.ObjectId(input.departmentId),
        credits: input.credits,
        courseType: input.courseType,
        contactHoursPerWeek: input.contactHoursPerWeek ?? null,
        createdBy: actorUserId,
        updatedBy: actorUserId,
      });
      createdId = toId(created._id);
    } catch (error) {
      if ((error as { code?: number }).code === 11000) {
        throw duplicateRecord(`A course with the code ${input.code} already exists`);
      }
      throw error;
    }

    await deps.audit.record({
      action: "course.created",
      resourceType: "course",
      resourceId: createdId,
      resourceLabel: input.code,
      actor: { userId: actorUserId },
      changes: diffFields({}, input),
    });
    await deps.cache.invalidate(invalidationPlan());
    return getCourse(createdId);
  }

  /**
   * Partial course update.
   *
   * Only keys present in `input` are written. The route validates with a variant of
   * the contract schema that drops `courseType`'s `.default('theory')`, because
   * Zod's `.partial()` keeps field defaults and a PATCH that omitted the type would
   * otherwise silently re-type a practical course as theory.
   */
  async function updateCourse(
    id: string,
    input: UpdateCourseInput,
    actorUserId: string | null,
  ): Promise<ReturnType<typeof serialiseCourse>> {
    const before = await CourseModel.findById(id).lean();
    if (!before) throw notFound("Course", id);

    if (input.departmentId) {
      const department = await mongo.connection
        .collection(COLLECTIONS.departments)
        .findOne(
          { _id: new Types.ObjectId(input.departmentId), status: "active" },
          { projection: { _id: 1 } },
        );
      if (!department) throw referentialIntegrity("The selected department does not exist or has been archived");
    }

    const patch: Record<string, unknown> = {};
    const assign = (field: string, value: unknown): void => {
      if (value !== undefined) patch[field] = value;
    };
    assign("code", input.code);
    assign("title", input.title);
    assign("description", input.description);
    assign("departmentId", input.departmentId && new Types.ObjectId(input.departmentId));
    assign("credits", input.credits);
    assign("courseType", input.courseType);
    assign("contactHoursPerWeek", input.contactHoursPerWeek);
    patch["updatedBy"] = actorUserId;

    try {
      await CourseModel.updateOne({ _id: new Types.ObjectId(id) }, { $set: patch });
    } catch (error) {
      if ((error as { code?: number }).code === 11000) {
        throw duplicateRecord("Another course already uses this code");
      }
      throw error;
    }

    await deps.audit.record({
      action: "course.updated",
      resourceType: "course",
      resourceId: id,
      resourceLabel: String(before.code),
      actor: { userId: actorUserId },
      changes: diffFields(before as unknown as Record<string, unknown>, patch),
    });
    await deps.cache.invalidate(invalidationPlan());
    return getCourse(id);
  }

  async function archiveCourse(
    id: string,
    reason: string,
    actorUserId: string | null,
  ): Promise<ReturnType<typeof serialiseCourse>> {
    const before = await CourseModel.findById(id).lean();
    if (!before) throw notFound("Course", id);

    // A course that is still taught cannot be archived: its offerings, and the
    // attendance and marks behind them, would be orphaned.
    const activeOfferings = await CourseOfferingModel.countDocuments({ courseId: before._id, status: "active" });
    if (activeOfferings > 0) {
      throw referentialIntegrity(
        `Cannot archive course ${before.code} while it has ${activeOfferings} active course offering(s). ` +
          "Archive those offerings first.",
      );
    }

    const patch = {
      status: "archived" as const,
      archivedAt: new Date(),
      archivedBy: actorUserId ? new Types.ObjectId(actorUserId) : null,
      archiveReason: reason,
      updatedBy: actorUserId,
    };
    await CourseModel.updateOne({ _id: before._id }, { $set: patch });

    await deps.audit.record({
      action: "course.archived",
      resourceType: "course",
      resourceId: id,
      resourceLabel: before.code,
      actor: { userId: actorUserId },
      reason,
      changes: diffFields(before as unknown as Record<string, unknown>, patch),
    });
    await deps.cache.invalidate(invalidationPlan());
    return getCourse(id);
  }

  // ————————————————————————— Offerings —————————————————————————

  /**
   * Instructors for a set of offerings in ONE aggregation.
   *
   * `faculty_assignments` is joined to `faculty_profiles` (for the employee record)
   * and `users` (for the account), preserving every assignment that has no profile
   * so a half-provisioned account is still visible rather than silently dropped.
   * Served by `{ courseOfferingId: 1, isActive: 1 }`.
   */
  async function loadInstructors(offeringIds: readonly string[]): Promise<Map<string, OfferingInstructor[]>> {
    const grouped = new Map<string, OfferingInstructor[]>();
    if (offeringIds.length === 0) return grouped;

    const rows = await FacultyAssignmentModel.aggregate<InstructorRow>([
      {
        $match: {
          courseOfferingId: { $in: offeringIds.map((id) => new Types.ObjectId(id)) },
          isActive: true,
        },
      },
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
        $project: {
          courseOfferingId: 1,
          facultyUserId: 1,
          role: 1,
          assignedAt: 1,
          fullName: { $ifNull: ["$profile.fullName", "$account.name"] },
          email: "$account.email",
          photoUrl: { $ifNull: ["$profile.photoUrl", "$account.photoUrl"] },
        },
      },
      { $sort: { assignedAt: 1 } },
    ]);

    for (const row of rows) {
      const list = grouped.get(toId(row.courseOfferingId)) ?? [];
      list.push({
        assignmentId: toId(row._id),
        faculty: {
          id: toId(row.facultyUserId),
          name: row.fullName ?? "",
          email: row.email ?? null,
          photoUrl: row.photoUrl ?? null,
        },
        role: row.role as OfferingInstructor["role"],
        assignedAt: row.assignedAt,
      });
      grouped.set(toId(row.courseOfferingId), list);
    }

    for (const list of grouped.values()) {
      list.sort((a, b) => {
        const byRole = ROLE_RANK[a.role] - ROLE_RANK[b.role];
        if (byRole !== 0) return byRole;
        return new Date(a.assignedAt).getTime() - new Date(b.assignedAt).getTime();
      });
    }

    return grouped;
  }

  async function loadOffering(id: string): Promise<CourseOfferingDto> {
    // Refs are resolved with `populate`, which issues one query per path for the
    // whole page rather than one per document.
    const doc = await CourseOfferingModel.find({ _id: new Types.ObjectId(id) })
      .populate("courseId", "code title")
      .populate("termId", "code name")
      .populate("sectionId", "code name")
      .populate("batchId", "code name")
      .populate("programmeId", "code name")
      .populate("departmentId", "code name")
      .lean();
    const row = doc[0];
    if (!row) throw notFound("Course offering", id);
    const instructors = await loadInstructors([id]);
    return serialiseCourseOffering(
      row,
      instructors.get(id) ?? [],
    );
  }

  /** Offering identifiers the given faculty member is actively assigned to. */
  async function offeringIdsForFaculty(userId: string): Promise<Types.ObjectId[]> {
    // Served by `{ facultyUserId: 1, isActive: 1 }`.
    const rows = await FacultyAssignmentModel.find({
      facultyUserId: new Types.ObjectId(userId),
      isActive: true,
    })
      .select("courseOfferingId")
      .lean();
    return rows.map((row) => row.courseOfferingId);
  }

  async function listOfferings(
    query: ListCourseOfferingsQuery,
    principal: AuthenticatedPrincipal,
  ): Promise<OfferingListResult> {
    const filter: Record<string, unknown> = {};
    if (query.termId) filter["termId"] = new Types.ObjectId(query.termId);
    if (query.sectionId) filter["sectionId"] = new Types.ObjectId(query.sectionId);
    if (query.programmeId) filter["programmeId"] = new Types.ObjectId(query.programmeId);
    if (query.courseId) filter["courseId"] = new Types.ObjectId(query.courseId);
    if (query.status) filter["status"] = query.status;

    /**
     * `mine` is a scope rule, not a hint: it is intersected with (never replaced by)
     * any explicit faculty filter, so a caller cannot use `mine=false` plus a
     * faculty id to read another instructor's offerings where `offering:read` is
     * present but scope is limited.
     */
    const scopeSets: Types.ObjectId[][] = [];
    if (query.mine) scopeSets.push(await offeringIdsForFaculty(principal.userId));
    if (query.facultyUserId) scopeSets.push(await offeringIdsForFaculty(query.facultyUserId));

    if (scopeSets.length > 0) {
      const [first, ...rest] = scopeSets;
      let scoped = first;
      for (const next of rest) {
        const allowed = new Set(next.map((id) => toId(id)));
        scoped = scoped.filter((id) => allowed.has(toId(id)));
      }
      filter["_id"] = { $in: scoped };
    }

    const sortBy = query.sortBy === "updatedAt" ? "updatedAt" : "createdAt";
    const sort: Record<string, 1 | -1> = { [sortBy]: query.sortDir === "asc" ? 1 : -1 };
    const skip = (query.page - 1) * query.pageSize;

    const [docs, total] = await Promise.all([
      // Served by `{ termId: 1, status: 1, createdAt: -1 }` for the default list.
      CourseOfferingModel.find(filter)
        .sort(sort)
        .skip(skip)
        .limit(query.pageSize)
        .populate("courseId", "code title")
        .populate("termId", "code name")
        .populate("sectionId", "code name")
        .populate("batchId", "code name")
        .populate("programmeId", "code name")
        .populate("departmentId", "code name")
        .lean(),
      CourseOfferingModel.countDocuments(filter),
    ]);

    const instructors = await loadInstructors(docs.map((doc) => toId(doc._id)));
    return {
      items: docs.map((doc) =>
        serialiseCourseOffering(
          doc as unknown as CourseOfferingSource,
          instructors.get(toId(doc._id)) ?? [],
        ),
      ),
      total,
    };
  }

  async function createOffering(
    input: CreateCourseOfferingRequest,
    actorUserId: string | null,
  ): Promise<CourseOfferingDto> {
    const createdId = await withTransaction(
      mongo,
      async (session) => {
        const [course, term, section] = await Promise.all([
          CourseModel.findById(input.courseId).select("code credits departmentId status").lean(),
          AcademicTermModel.findById(input.termId).select("code status").lean(),
          SectionModel.findById(input.sectionId).select("code batchId programmeId status").lean(),
        ]);

        if (!course) throw referentialIntegrity("The selected course does not exist");
        if (course.status !== "active") throw referentialIntegrity(`Course ${course.code} has been archived`);
        if (!term) throw referentialIntegrity("The selected academic term does not exist");
        if (!section) throw referentialIntegrity("The selected section does not exist");
        if (section.status !== "active") {
          throw referentialIntegrity(`Section ${section.code} has been archived`);
        }

        if (input.attendancePolicyOverrideId) {
          const policy = await mongo.connection
            .collection(COLLECTIONS.attendancePolicies)
            .findOne(
              { _id: new Types.ObjectId(input.attendancePolicyOverrideId), status: "active" },
              { projection: { _id: 1 } },
            );
          if (!policy) throw referentialIntegrity("The selected attendance policy does not exist");
        }

        const override = input.assessmentSchemeOverride
          ? assessmentSchemeSchema.parse(input.assessmentSchemeOverride)
          : null;

        const document = {
          courseId: new Types.ObjectId(input.courseId),
          termId: new Types.ObjectId(input.termId),
          sectionId: new Types.ObjectId(input.sectionId),
          // Derived server-side from the section and the course; the client never
          // supplies these, so an offering cannot be pointed at another programme.
          programmeId: section.programmeId,
          batchId: section.batchId,
          departmentId: course.departmentId,
          mode: input.mode,
          credits: input.credits ?? course.credits,
          assessmentSchemeOverride: override,
          attendancePolicyOverrideId: input.attendancePolicyOverrideId
            ? new Types.ObjectId(input.attendancePolicyOverrideId)
            : null,
          enrolledCount: 0,
          createdBy: actorUserId,
          updatedBy: actorUserId,
        };

        let created: { _id: unknown };
        try {
          created = session
            ? (await CourseOfferingModel.create([document], { session }))[0]
            : await CourseOfferingModel.create(document);
        } catch (error) {
          if ((error as { code?: number }).code === 11000) {
            throw duplicateRecord(
              "This course is already offered to this section in this term with the same mode",
            );
          }
          throw error;
        }

        const createdOid = created._id as Types.ObjectId;

        // Inline instructor assignment. Roles are unique within the request (the
        // contract refines that), and the offering is new so no active holder can
        // exist yet; the partial unique index is still the final guard.
        const seenRoles = new Set<string>();
        for (const entry of input.facultyAssignments ?? []) {
          if (seenRoles.has(entry.role)) {
            throw validationError("Only one instructor may hold each role on an offering", [
              {
                path: "facultyAssignments",
                code: "custom",
                message: "Duplicate instructor role",
              },
            ]);
          }
          seenRoles.add(entry.role);

          const profile = await loadActiveFacultyProfile(deps, entry.facultyUserId);
          if (!profile) {
            throw referentialIntegrity(
              "The selected faculty member does not have an active faculty profile",
            );
          }
          const assignment = {
            courseOfferingId: createdOid,
            facultyUserId: new Types.ObjectId(entry.facultyUserId),
            departmentId: profile.departmentId,
            role: entry.role,
            assignedAt: new Date(),
            assignedBy: actorUserId ? new Types.ObjectId(actorUserId) : null,
            isActive: true,
          };
          if (session) await FacultyAssignmentModel.create([assignment], { session });
          else await FacultyAssignmentModel.create(assignment);

          await deps.audit.record({
            action: "faculty_assignment.created",
            resourceType: "faculty_assignment",
            resourceId: entry.facultyUserId,
            actor: { userId: actorUserId },
            changes: [
              { field: "courseOfferingId", before: null, after: toId(createdOid) },
              { field: "role", before: null, after: entry.role },
            ],
            session,
          });
        }

        await deps.audit.record({
          action: "offering.created",
          resourceType: "course_offering",
          resourceId: toId(createdOid),
          resourceLabel: `${course.code}/${section.code}`,
          actor: { userId: actorUserId },
          changes: diffFields({}, {
            courseId: input.courseId,
            termId: input.termId,
            sectionId: input.sectionId,
            mode: document.mode,
            credits: document.credits,
          }),
          session,
        });

        return toId(createdOid);
      },
      { logger, label: "courses.createOffering" },
    );

    await deps.cache.invalidate(invalidationPlan());
    return loadOffering(createdId);
  }

  async function updateOffering(
    id: string,
    input: UpdateCourseOfferingRequest,
    actorUserId: string | null,
  ): Promise<CourseOfferingDto> {
    const before = await CourseOfferingModel.findById(id).lean();
    if (!before) throw notFound("Course offering", id);

    if (input.attendancePolicyOverrideId) {
      const policy = await mongo.connection
        .collection(COLLECTIONS.attendancePolicies)
        .findOne(
          { _id: new Types.ObjectId(input.attendancePolicyOverrideId), status: "active" },
          { projection: { _id: 1 } },
        );
      if (!policy) throw referentialIntegrity("The selected attendance policy does not exist");
    }

    const patch: Record<string, unknown> = {};
    if (input.mode !== undefined) patch["mode"] = input.mode;
    if (input.credits !== undefined) patch["credits"] = input.credits;
    if (input.assessmentSchemeOverride !== undefined) {
      patch["assessmentSchemeOverride"] = input.assessmentSchemeOverride
        ? assessmentSchemeSchema.parse(input.assessmentSchemeOverride)
        : null;
    }
    if (input.attendancePolicyOverrideId !== undefined) {
      patch["attendancePolicyOverrideId"] = input.attendancePolicyOverrideId
        ? new Types.ObjectId(input.attendancePolicyOverrideId)
        : null;
    }
    patch["updatedBy"] = actorUserId;

    await CourseOfferingModel.updateOne({ _id: new Types.ObjectId(id) }, { $set: patch });

    await deps.audit.record({
      action: "offering.updated",
      resourceType: "course_offering",
      resourceId: id,
      resourceLabel: toId(before.courseId),
      actor: { userId: actorUserId },
      changes: diffFields(before as unknown as Record<string, unknown>, patch),
    });
    await deps.cache.invalidate(invalidationPlan());
    return loadOffering(id);
  }

  async function archiveOffering(
    id: string,
    reason: string,
    actorUserId: string | null,
  ): Promise<CourseOfferingDto> {
    const before = await CourseOfferingModel.findById(id).lean();
    if (!before) throw notFound("Course offering", id);

    // Archiving with a live roster would strand attendance and marks for students
    // who are still notionally taking the subject. Drop them explicitly first.
    const activeEnrolments = await mongo.connection
      .collection(COLLECTIONS.enrolments)
      .countDocuments({ courseOfferingId: before._id, status: "active" });
    if (activeEnrolments > 0) {
      throw referentialIntegrity(
        `Cannot archive this offering while ${activeEnrolments} student(s) are still actively enrolled. ` +
          "Drop or complete those enrolments first.",
      );
    }

    const patch = {
      status: "archived" as const,
      archivedAt: new Date(),
      archivedBy: actorUserId ? new Types.ObjectId(actorUserId) : null,
      archiveReason: reason,
      updatedBy: actorUserId,
    };
    await CourseOfferingModel.updateOne({ _id: before._id }, { $set: patch });

    await deps.audit.record({
      action: "offering.archived",
      resourceType: "course_offering",
      resourceId: id,
      actor: { userId: actorUserId },
      reason,
      changes: diffFields(before as unknown as Record<string, unknown>, patch),
    });
    await deps.cache.invalidate(invalidationPlan());
    return loadOffering(id);
  }

  // ————————————————————————— Roster —————————————————————————

  async function isActiveInstructor(offeringId: string, userId: string): Promise<boolean> {
    // Served by `{ courseOfferingId: 1, isActive: 1 }`.
    const exists = await FacultyAssignmentModel.exists({
      courseOfferingId: new Types.ObjectId(offeringId),
      facultyUserId: new Types.ObjectId(userId),
      isActive: true,
    });
    return Boolean(exists);
  }

  interface RosterCacheValue {
    readonly offering: OfferingRoster["offering"];
    readonly students: RosterEntry[];
    readonly total: number;
  }

  /**
   * Builds the roster for one offering.
   *
   * One aggregation joins `student_profiles` (identity, roll number) and `sections`
   * (section label), filtered by the `{ courseOfferingId: 1, status: 1 }` index on
   * `enrolments` — the index that makes this the cheapest read in the product.
   * Sorting happens in the database so the client never re-sorts a page it cannot
   * see in full.
   */
  async function buildRoster(
    offering: CourseOfferingDto,
    offeringId: string,
    query: { includeDropped: boolean; search?: string },
  ): Promise<RosterCacheValue> {
    const match: Record<string, unknown> = { courseOfferingId: new Types.ObjectId(offeringId) };
    if (!query.includeDropped) match["status"] = "active";

    const pipeline: Record<string, unknown>[] = [
      { $match: match },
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
          as: "section",
        },
      },
      { $unwind: { path: "$section", preserveNullAndEmptyArrays: true } },
    ];

    if (query.search) {
      const term = query.search.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
      pipeline.push({
        $match: {
          $or: [
            { "student.fullName": { $regex: term, $options: "i" } },
            { "student.enrollmentNumber": { $regex: term, $options: "i" } },
          ],
        },
      });
    }

    pipeline.push(
      {
        $project: {
          enrolmentId: "$_id",
          studentUserId: 1,
          enrollmentNumber: "$student.enrollmentNumber",
          fullName: "$student.fullName",
          photoUrl: "$student.photoUrl",
          sectionName: "$section.name",
          status: 1,
          rollNumber: "$student.rollNumber",
        },
      },
      // Stable human ordering: roll number inside the section, then the
      // institutional enrolment number as a tie-breaker for un-numbered students.
      { $sort: { rollNumber: 1, enrollmentNumber: 1 } },
    );

    const rows = await mongo.connection
      .collection(COLLECTIONS.enrolments)
      .aggregate<RosterEntry & { _id: unknown }>(pipeline)
      .toArray();

    const students: RosterEntry[] = rows.map((row) => ({
      enrolmentId: toId(row._id),
      studentUserId: toId(row.studentUserId),
      enrollmentNumber: typeof row.enrollmentNumber === "string" ? row.enrollmentNumber : "",
      fullName: typeof row.fullName === "string" ? row.fullName : "",
      photoUrl: typeof row.photoUrl === "string" ? row.photoUrl : null,
      sectionName: typeof row.sectionName === "string" ? row.sectionName : null,
      status: row.status,
      rollNumber: typeof row.rollNumber === "string" ? row.rollNumber : null,
    }));

    // The roster returns the six fields its consumers render, not the full
    // offering DTO: a roster response is fetched on every marks and attendance
    // screen, and shipping the whole offering graph would be over-fetching.
    const rosterOffering: OfferingRoster["offering"] = {
      id: offering.id,
      courseCode: offering.course?.code ?? "",
      courseTitle: offering.courseTitle,
      termName: offering.term?.name ?? "",
      sectionName: offering.section?.name ?? "",
      credits: offering.credits,
    };

    return { offering: rosterOffering, students, total: students.length };
  }

  async function getOfferingRoster(
    offeringId: string,
    principal: AuthenticatedPrincipal,
    query: { includeDropped: boolean; search?: string },
  ): Promise<OfferingRoster> {
    const offering = await loadOffering(offeringId);

    /**
     * Resource-scope check, deliberately separate from the route's permission
     * check. Holding `offering:read` does not entitle a caller to any roster;
     * holding `attendance:read:any` and being an administrator does, because that
     * is the registrar/invigilator case.
     */
    const assigned = await isActiveInstructor(offeringId, principal.userId);
    const isAdministrator =
      principal.primaryRole === "admin" || principal.roles.includes("admin");

    if (!assigned && !(isAdministrator && hasPermission(principal.permissions, "attendance:read:any"))) {
      throw scopeDenied("You are not assigned to this course offering");
    }

    const cached = await deps.cache.getOrLoad<RosterCacheValue>(
      {
        group: CACHE_GROUPS.users,
        domain: userDomains.roster(offeringId),
        // The query shape is part of the key: a cached full roster must never be
        // served for a filtered or dropped-inclusive request.
        parts: [query.includeDropped, query.search ?? ""],
      },
      {
        ttlSeconds: deps.env.CACHE_ACADEMIC_METADATA_TTL_SECONDS,
        load: () => buildRoster(offering, offeringId, query),
      },
    );

    // `generatedAt` is deliberately outside the cached value: the roster's content
    // may be a minute old, but the response says when it was actually served.
    return { ...cached.value, generatedAt: new Date().toISOString() };
  }

  async function resolveScheme(offeringId: string): Promise<SchemeResolution> {
    const offering = await CourseOfferingModel.findById(offeringId)
      .select("assessmentSchemeOverride programmeId")
      .lean();
    if (!offering) throw notFound("Course offering", offeringId);
    return resolveEffectiveSchemeForOffering(deps, {
      _id: offering._id,
      programmeId: offering.programmeId,
      assessmentSchemeOverride: offering.assessmentSchemeOverride,
    });
  }

  return {
    listCourses,
    getCourse,
    createCourse,
    updateCourse,
    archiveCourse,
    listOfferings,
    getOffering: loadOffering,
    createOffering,
    updateOffering,
    archiveOffering,
    getOfferingRoster,
    resolveEffectiveSchemeForOffering: resolveScheme,
    isActiveInstructor,
  };
}
