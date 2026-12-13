import { Types } from "mongoose";

import {
  INLINE_EXPORT_ROW_LIMIT,
  buildPaginationMeta,
  type listReportsQuerySchema,
  type AttendanceShortageReport,
  type CourseAssessmentReport,
  type CourseAttendanceReport,
  type ExportRequest,
  type PaginatedResponse,
} from "@ams/contracts";

import type { Deps } from "../module-deps.js";
import type { AuthenticatedPrincipal } from "../../types/express.js";
import { AppError, scopeDenied } from "../../infra/errors/app-error.js";
import { requireIso, toId, toNamedRef } from "../../infra/serialisation.js";
import { buildCsv, safeFileName, type CsvColumn } from "../../infra/csv.js";
import { assertInstructorScope } from "../auth/authorization.middleware.js";
import { createAttendanceSummaryService, type AttendanceSummaryService } from "../attendance/index.js";
import { createAssessmentsService, type AssessmentsService } from "../assessments/index.js";
import { createEnrolmentsService } from "../enrolments/index.js";


export interface ReportsService {
  courseAttendance(
    offeringId: string,
    principal: AuthenticatedPrincipal,
  ): Promise<CourseAttendanceReport>;
  courseAssessment(
    offeringId: string,
    principal: AuthenticatedPrincipal,
  ): Promise<CourseAssessmentReport>;
  attendanceShortage(
    query: ReturnType<typeof listReportsQuerySchema.parse>,
    principal: AuthenticatedPrincipal,
  ): Promise<AttendanceShortageReport>;
  exportDataset(
    input: ExportRequest,
    principal: AuthenticatedPrincipal | null,
  ): Promise<{ fileName: string; csv: string; rowCount: number }>;
}

export interface ReportsServiceDeps {
  readonly attendanceSummary?: AttendanceSummaryService;
  readonly assessments?: AssessmentsService;
}

export function createReportsService(
  deps: Deps,
  injected: ReportsServiceDeps = {},
): ReportsService {
  const attendanceSummary = injected.attendanceSummary ?? createAttendanceSummaryService(deps);
  const assessments = injected.assessments ?? createAssessmentsService(deps);

  async function assertReportable(
    principal: AuthenticatedPrincipal,
    offeringId: string,
  ): Promise<void> {
    if (principal.primaryRole === "admin") return;
    await assertInstructorScope(deps, principal, offeringId, {
      allowAnyPermission: "report:read",
    });
  }

  async function courseAttendance(
    offeringId: string,
    principal: AuthenticatedPrincipal,
  ): Promise<CourseAttendanceReport> {
    await assertReportable(principal, offeringId);
    return attendanceSummary.summariseOffering({ courseOfferingId: offeringId });
  }

  async function courseAssessment(
    offeringId: string,
    principal: AuthenticatedPrincipal,
  ): Promise<CourseAssessmentReport> {
    await assertReportable(principal, offeringId);
    return assessments.offeringReport(offeringId, principal);
  }

  async function attendanceShortage(
    query: ReturnType<typeof listReportsQuerySchema.parse>,
    principal: AuthenticatedPrincipal,
  ): Promise<AttendanceShortageReport> {
    const { EnrollmentLookup } = await buildShortageScope(deps, principal, query);

    const { AttendanceRecordModel } = await import("../attendance/index.js");
    const { StudentProfileModel } = await import("../users/index.js");
    const { ProgrammeModel, AcademicTermModel } = await import("../academic/index.js");
    const { applyPolicy, attendanceRecovery } = await import("@ams/domain");

    const termId = query.termId ? new Types.ObjectId(query.termId) : null;
    const term = termId
      ? await AcademicTermModel.findById(termId, { code: 1, name: 1 }).lean()
      : await AcademicTermModel.findOne({ isCurrent: true, status: "active" }).lean();

    const offeringIds = EnrollmentLookup.offeringIds;

    const policy = (
      await deps.settings.resolveAttendancePolicy({
        programmeId: query.programmeId ?? null,
      })
    ).policy;

    const sessionLookup = {
      $lookup: {
        from: "attendance_sessions",
        localField: "sessionId",
        foreignField: "_id",
        as: "session",
        pipeline: [
          {
            $match: {
              status: "held",
              submissionState: "submitted",
              ...(termId ? { termId } : {}),
            },
          },
          { $project: { courseOfferingId: 1 } },
        ],
      },
    };

    const tallies = await AttendanceRecordModel.aggregate<{
      _id: { student: unknown; offering: unknown };
      buckets: Array<{ status: string; count: number }>;
    }>([
      { $match: { courseOfferingId: { $in: offeringIds } } },
      sessionLookup,
      { $unwind: "$session" },
      {
        $group: {
          _id: { student: "$studentUserId", offering: "$courseOfferingId" },
          buckets: { $push: { status: "$status", count: 1 } },
        },
      },
    ]);

    const byStudent = new Map<
      string,
      { tally: { present: number; absent: number; late: number; excused: number; cancelled: number }; shortSubjects: number }
    >();

    for (const row of tallies) {
      const studentId = toId(row._id.student);
      const entry = byStudent.get(studentId) ?? {
        tally: { present: 0, absent: 0, late: 0, excused: 0, cancelled: 0 },
        shortSubjects: 0,
      };
      const subjectTally = { present: 0, absent: 0, late: 0, excused: 0, cancelled: 0 };
      for (const bucket of row.buckets) {
        const key = bucket.status as keyof typeof subjectTally;
        if (key in subjectTally) {
          subjectTally[key] += bucket.count;
          entry.tally[key] += bucket.count;
        }
      }
      const subjectOutcome = applyPolicy(subjectTally, policy);
      if (
        subjectOutcome.conducted > 0 &&
        (subjectOutcome.attended / subjectOutcome.conducted) * 100 < policy.minimumAttendancePercentage
      ) {
        entry.shortSubjects += 1;
      }
      byStudent.set(studentId, entry);
    }

    const studentIds = [...byStudent.keys()];
    const profiles = await StudentProfileModel.find(
      { userId: { $in: studentIds } },
      { userId: 1, enrollmentNumber: 1, fullName: 1, programmeId: 1, sectionId: 1 },
    )
      .populate("programmeId", "code name")
      .populate("sectionId", "code name")
      .lean();
    const profileByUser = new Map(profiles.map((profile) => [toId(profile.userId), profile]));

    const rows = studentIds
      .map((studentId) => {
        const entry = byStudent.get(studentId);
        if (!entry) return null;
        const outcome = applyPolicy(entry.tally, policy);
        const profile = profileByUser.get(studentId);
        const percentage =
          outcome.conducted > 0
            ? Math.round((outcome.attended / outcome.conducted) * 1000) / 10
            : null;
        return {
          studentUserId: studentId,
          enrollmentNumber: profile?.enrollmentNumber ?? "",
          fullName: profile?.fullName ?? "",
          programme: toNamedRef(profile?.programmeId)?.name ?? null,
          section: toNamedRef(profile?.sectionId)?.name ?? null,
          conducted: outcome.conducted,
          attended: outcome.attended,
          percentage,
          standing:
            percentage === null
              ? ("no_data" as const)
              : percentage < policy.minimumAttendancePercentage
                ? ("short" as const)
                : percentage <
                    policy.minimumAttendancePercentage + policy.shortageWarningMarginPercent
                  ? ("warning" as const)
                  : ("sufficient" as const),
          classesNeededToRecover: attendanceRecovery(entry.tally, policy).classesNeededToRecover,
          subjectsBelowThreshold: entry.shortSubjects,
        };
      })
      .filter((row): row is NonNullable<typeof row> => row !== null)
      .filter((row) => (query.belowThresholdOnly ? row.standing === "short" : true))
      .filter((row) =>
        query.minimumPercentage === undefined ? true : (row.percentage ?? 0) < query.minimumPercentage,
      )
      .sort(
        (a, b) =>
          (a.percentage ?? 0) - (b.percentage ?? 0) ||
          b.subjectsBelowThreshold - a.subjectsBelowThreshold,
      );

    const page = query.page ?? 1;
    const pageSize = query.pageSize ?? 25;
    const start = (page - 1) * pageSize;

    return {
      scope: {
        term: term ? toNamedRef(term) : null,
        programme: null,
        section: null,
      },
      policy,
      rows: rows.slice(start, start + pageSize),
      total: rows.length,
      generatedAt: new Date().toISOString(),
    };
  }

  async function exportDataset(
    input: ExportRequest,
    principal: AuthenticatedPrincipal | null,
  ): Promise<{ fileName: string; csv: string; rowCount: number }> {
    if (!principal) throw scopeDenied("An export requires an authenticated caller");

    switch (input.dataset) {
      case "attendance_register":
      case "attendance_summary": {
        if (!input.courseOfferingId) {
          throw new AppError("VALIDATION_FAILED", "Select a course offering to export", {
            issues: [{ path: "courseOfferingId", code: "required", message: "Required" }],
          });
        }
        await assertReportable(principal, input.courseOfferingId);

        const report = await attendanceSummary.summariseOffering({
          courseOfferingId: input.courseOfferingId,
        });

        if (report.students.length > INLINE_EXPORT_ROW_LIMIT) {
          throw new AppError(
            "ACADEMIC_RULE_VIOLATION",
            `This export covers ${report.students.length} rows, which exceeds the ${INLINE_EXPORT_ROW_LIMIT}-row inline limit. Run it as a background job.`,
            { details: { rowCount: report.students.length, limit: INLINE_EXPORT_ROW_LIMIT, suggestedJob: true } },
          );
        }

        const columns: Array<CsvColumn<(typeof report.students)[number]>> = [
          { header: "Enrolment number", value: (row) => row.enrollmentNumber },
          { header: "Student", value: (row) => row.fullName },
          { header: "Conducted", value: (row) => row.conducted },
          { header: "Present", value: (row) => row.present },
          { header: "Absent", value: (row) => row.absent },
          { header: "Late", value: (row) => row.late },
          { header: "Excused", value: (row) => row.excused },
          { header: "Attendance %", value: (row) => row.percentage ?? "" },
          { header: "Required %", value: (row) => row.requiredPercentage },
          { header: "Standing", value: (row) => row.standing },
          { header: "Classes needed to recover", value: (row) => row.classesNeededToRecover ?? "" },
        ];

        return {
          fileName: safeFileName(
            `${report.offering.courseCode}-${report.offering.sectionName}-attendance`,
          ),
          csv: buildCsv(columns, report.students),
          rowCount: report.students.length,
        };
      }

      case "assessment_marks":
      case "internal_totals": {
        if (!input.courseOfferingId) {
          throw new AppError("VALIDATION_FAILED", "Select a course offering to export", {
            issues: [{ path: "courseOfferingId", code: "required", message: "Required" }],
          });
        }
        await assertReportable(principal, input.courseOfferingId);
        const result = await assessments.exportMarks(input.courseOfferingId, principal);
        const rowCount = result.csv.split("\r\n").length - 2;
        if (rowCount > INLINE_EXPORT_ROW_LIMIT) {
          throw new AppError(
            "ACADEMIC_RULE_VIOLATION",
            `This export covers ${rowCount} rows, which exceeds the ${INLINE_EXPORT_ROW_LIMIT}-row inline limit. Run it as a background job.`,
            { details: { rowCount, limit: INLINE_EXPORT_ROW_LIMIT, suggestedJob: true } },
          );
        }
        return { fileName: result.fileName, csv: result.csv, rowCount };
      }

      case "student_roster": {
        const enrolments = createEnrolmentsService(deps);
        const page = await enrolments.list(
          {
            page: 1,
            pageSize: INLINE_EXPORT_ROW_LIMIT + 1,
            sortBy: "createdAt",
            sortDir: "desc",
            courseOfferingId: input.courseOfferingId,
            programmeId: input.programmeId,
            sectionId: input.sectionId,
            termId: input.termId,
            status: "active",
          } as never,
          principal,
        );

        if (page.items.length > INLINE_EXPORT_ROW_LIMIT) {
          throw new AppError(
            "ACADEMIC_RULE_VIOLATION",
            `This export exceeds the ${INLINE_EXPORT_ROW_LIMIT}-row inline limit. Run it as a background job.`,
            { details: { limit: INLINE_EXPORT_ROW_LIMIT, suggestedJob: true } },
          );
        }

        const columns: Array<CsvColumn<(typeof page.items)[number]>> = [
          { header: "Enrolment number", value: (row) => row.student.enrollmentNumber },
          { header: "Student", value: (row) => row.student.fullName },
          { header: "Course", value: (row) => row.offering.courseCode },
          { header: "Course title", value: (row) => row.offering.courseTitle },
          { header: "Section", value: (row) => row.offering.sectionName },
          { header: "Term", value: (row) => row.offering.termName },
          { header: "Status", value: (row) => row.status },
          { header: "Enrolled on", value: (row) => requireIso(row.enrolledAt) },
        ];

        return {
          fileName: safeFileName("student-roster"),
          csv: buildCsv(columns, page.items),
          rowCount: page.items.length,
        };
      }

      case "enrolment_list": {
        const enrolments = createEnrolmentsService(deps);
        const page = await enrolments.list(
          {
            page: 1,
            pageSize: INLINE_EXPORT_ROW_LIMIT + 1,
            sortBy: "createdAt",
            sortDir: "desc",
            courseOfferingId: input.courseOfferingId,
            programmeId: input.programmeId,
            sectionId: input.sectionId,
            termId: input.termId,
          } as never,
          principal,
        );

        const columns: Array<CsvColumn<(typeof page.items)[number]>> = [
          { header: "Enrolment number", value: (row) => row.student.enrollmentNumber },
          { header: "Student", value: (row) => row.student.fullName },
          { header: "Course", value: (row) => row.offering.courseCode },
          { header: "Section", value: (row) => row.offering.sectionName },
          { header: "Term", value: (row) => row.offering.termName },
          { header: "Status", value: (row) => row.status },
        ];

        return {
          fileName: safeFileName("enrolments"),
          csv: buildCsv(columns, page.items),
          rowCount: page.items.length,
        };
      }

      case "audit_log": {
        if (!principal.permissions.includes("audit:read")) throw scopeDenied();
        const { AuditLogModel } = await import("../audit/index.js");

        const filter: Record<string, unknown> = {};
        if (input.from || input.to) {
          const range: Record<string, Date> = {};
          if (input.from) range["$gte"] = new Date(`${input.from}T00:00:00.000Z`);
          if (input.to) range["$lte"] = new Date(`${input.to}T23:59:59.999Z`);
          filter["at"] = range;
        }

        const rows = await AuditLogModel.find(filter)
          .sort({ at: -1 })
          .limit(INLINE_EXPORT_ROW_LIMIT + 1)
          .lean();

        if (rows.length > INLINE_EXPORT_ROW_LIMIT) {
          throw new AppError(
            "ACADEMIC_RULE_VIOLATION",
            `This export exceeds the ${INLINE_EXPORT_ROW_LIMIT}-row inline limit. Run it as a background job.`,
            { details: { limit: INLINE_EXPORT_ROW_LIMIT, suggestedJob: true } },
          );
        }

        const columns: Array<CsvColumn<(typeof rows)[number]>> = [
          { header: "Timestamp", value: (row) => requireIso(row.at) },
          { header: "Action", value: (row) => row.action },
          { header: "Actor role", value: (row) => row.actorRole ?? "" },
          { header: "Resource type", value: (row) => row.resourceType },
          { header: "Resource", value: (row) => row.resourceLabel ?? "" },
          { header: "Reason", value: (row) => row.reason ?? "" },
          { header: "Request id", value: (row) => row.requestId ?? "" },
          { header: "Changes", value: (row) => JSON.stringify(row.changes ?? []) },
        ];

        return {
          fileName: safeFileName("audit-log"),
          csv: buildCsv(columns, rows),
          rowCount: rows.length,
        };
      }

      default: {
        const unreachable: never = input.dataset;
        throw new AppError("VALIDATION_FAILED", `Unsupported export dataset: ${String(unreachable)}`);
      }
    }
  }

  return { courseAttendance, courseAssessment, attendanceShortage, exportDataset };
}

async function buildShortageScope(
  _deps: Deps,
  principal: AuthenticatedPrincipal,
  query: ReturnType<typeof listReportsQuerySchema.parse>,
): Promise<{ EnrollmentLookup: { offeringIds: Types.ObjectId[] } }> {
  const { CourseOfferingModel } = await import("../courses/index.js");
  const { FacultyAssignmentModel } = await import("../assignments/index.js");

  const filter: Record<string, unknown> = { status: "active" };
  if (query.termId) filter["termId"] = new Types.ObjectId(query.termId);
  if (query.programmeId) filter["programmeId"] = new Types.ObjectId(query.programmeId);
  if (query.sectionId) filter["sectionId"] = new Types.ObjectId(query.sectionId);

  if (principal.primaryRole === "admin") {
    if (query.courseOfferingId) filter["_id"] = new Types.ObjectId(query.courseOfferingId);
  } else {
    const assignments = await FacultyAssignmentModel.find(
      { facultyUserId: principal.userId, isActive: true },
      { courseOfferingId: 1 },
    ).lean();
    const permitted = assignments.map((assignment) => toId(assignment.courseOfferingId));

    if (query.courseOfferingId) {
      if (!permitted.includes(query.courseOfferingId)) {
        return { EnrollmentLookup: { offeringIds: [] } };
      }
      filter["_id"] = new Types.ObjectId(query.courseOfferingId);
    } else {
      if (permitted.length === 0) return { EnrollmentLookup: { offeringIds: [] } };
      filter["_id"] = { $in: permitted.map((id) => new Types.ObjectId(id)) };
    }
  }

  const offerings = await CourseOfferingModel.find(filter, { _id: 1 }).lean();
  return { EnrollmentLookup: { offeringIds: offerings.map((offering) => offering._id) } };
}

export { buildPaginationMeta };
export type { PaginatedResponse };
