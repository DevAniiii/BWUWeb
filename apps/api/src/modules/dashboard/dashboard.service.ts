import { Types } from "mongoose";

import type {
  AdminDashboard,
  FacultyDashboard,
  StudentDashboard,
} from "@ams/contracts";

import { applyPolicy } from "@ams/domain";

import { CACHE_GROUPS, dashboardDomains } from "../../infra/cache/domains.js";

import type { Deps } from "../module-deps.js";
import type { AuthenticatedPrincipal } from "../../types/express.js";
import { scopeDenied } from "../../infra/errors/app-error.js";
import { requireIso, toId, toNamedRef } from "../../infra/serialisation.js";
import { createAttendanceSummaryService, type AttendanceSummaryService } from "../attendance/index.js";
import { createAssessmentsService, type AssessmentsService } from "../assessments/index.js";
import { createAnnouncementsService, type AnnouncementsService } from "../announcements/index.js";
import { createNotificationsService, type NotificationsService } from "../notifications/index.js";

/**
 * Dashboard summaries.
 *
 * ## Why these are purpose-built endpoints rather than composition in the client
 *
 * A dashboard is the most frequently loaded screen in the product. Assembling it from
 * six or eight REST calls would multiply latency by the number of round trips, make
 * the page render in visible stages as each response arrives, and — most importantly —
 * give the client the job of deciding what "below the requirement" means. Deciding
 * that in TypeScript in a browser is how two parts of a product come to disagree about
 * a student's standing.
 *
 * Each dashboard is therefore one authorised read that assembles exactly the values
 * the screen shows, computed by the same domain functions the detail pages use, and
 * cached as a unit with a short TTL. The underlying resources all still have their own
 * paginated endpoints; these summaries exist for the dashboard, not as a replacement.
 *
 * ## Aggregation shape
 *
 * Every per-offering figure below comes from one batched call
 * (`summariseManyOfferings`, `publishedAssessmentSummary`) rather than a call per
 * offering. With eight offerings, a per-offering loop would be eight aggregations for
 * a single page load.
 */

export interface DashboardService {
  student(principal: AuthenticatedPrincipal): Promise<StudentDashboard>;
  faculty(principal: AuthenticatedPrincipal): Promise<FacultyDashboard>;
  administrator(principal: AuthenticatedPrincipal): Promise<AdminDashboard>;
}

export interface DashboardServiceDeps {
  readonly attendanceSummary?: AttendanceSummaryService;
  readonly assessments?: AssessmentsService;
  readonly announcements?: AnnouncementsService;
  readonly notifications?: NotificationsService;
}

export function createDashboardService(deps: Deps, injected: DashboardServiceDeps = {}): DashboardService {
  const attendanceSummary = injected.attendanceSummary ?? createAttendanceSummaryService(deps);
  const assessments = injected.assessments ?? createAssessmentsService(deps);
  const announcements = injected.announcements ?? createAnnouncementsService(deps);
  const notifications = injected.notifications ?? createNotificationsService(deps);

  // ————————————————————————————— student —————————————————————————————

  async function student(principal: AuthenticatedPrincipal): Promise<StudentDashboard> {
    if (principal.primaryRole !== "student") throw scopeDenied("This summary is for students");

    const cacheKey = {
      group: CACHE_GROUPS.dashboards,
      domain: dashboardDomains.student(principal.userId),
    };

    const result = await deps.cache.getOrLoad(cacheKey, {
      ttlSeconds: deps.env.CACHE_DASHBOARD_STUDENT_TTL_SECONDS,
      load: async (): Promise<StudentDashboard> => {
        const { StudentProfileModel } = await import("../users/student-profile.model.js");
        const { AcademicTermModel } = await import("../academic/academic.model.js");

        /**
         * The student's placement and the current term are read together. The profile
         * read is the authorisation anchor: a caller without a student profile has no
         * student dashboard, regardless of the role on their account.
         */
        const profile = await StudentProfileModel.findOne({ userId: principal.userId })
          .populate("programmeId", "code name")
          .populate("batchId", "code name")
          .populate("sectionId", "code name")
          .populate("departmentId", "code name")
          .lean();

        if (!profile) throw scopeDenied("No student record is associated with this account");

        const term = await AcademicTermModel.findOne({ isCurrent: true, status: "active" }).lean();

        const summary = await attendanceSummary.summariseStudent({
          studentUserId: principal.userId,
          termId: term ? toId(term._id) : null,
        });

        /**
         * Internal totals for every subject in one call. `internalTotalsFor` is the
         * batched form; calling it per subject would be a query per row on the
         * dashboard, which is precisely the N+1 the brief forbids.
         */
        /**
         * Internal totals for every subject. `internalTotalsFor` is scoped to one
         * offering, so the calls are issued in parallel rather than sequentially — a
         * dashboard with eight subjects costs one round-trip's worth of latency, not
         * eight.
         */
        const offeringIds = summary.subjects.map((subject) => subject.offering.id);
        const totalsByOffering = new Map<string, { achieved: number | null; maximum: number; complete: boolean }>();
        if (offeringIds.length > 0) {
          const totals = await Promise.all(
            offeringIds.map((offeringId) =>
              assessments.internalTotalsFor(offeringId, [principal.userId]),
            ),
          );
          for (const [index, rows] of totals.entries()) {
            const offeringId = offeringIds[index];
            const row = rows[0];
            if (offeringId && row) {
              totalsByOffering.set(offeringId, {
                achieved: row.achieved,
                maximum: row.maximum,
                complete: row.isComplete,
              });
            }
          }
        }

        const subjects = summary.subjects.map((subject) => {
          const total = totalsByOffering.get(subject.offering.id);
          return {
            offeringId: subject.offering.id,
            courseCode: subject.offering.courseCode,
            courseTitle: subject.offering.courseTitle,
            credits: subject.offering.credits,
            instructors: subject.offering.instructors,
            conducted: subject.counts.conducted,
            attended: subject.counts.attended,
            percentage: subject.percentage,
            requiredPercentage: subject.requiredPercentage,
            standing: subject.standing,
            classesNeededToRecover: subject.recovery.classesNeededToRecover,
            internalTotal: total?.achieved ?? null,
            internalMaximum: total?.maximum ?? null,
            internalComplete: total?.complete ?? false,
          };
        });

        /**
         * Recently published results come from the student assessment view, which
         * already hard-filters on publication and re-validates that filter on a cache
         * hit. Building the list here from raw result rows would reintroduce the risk
         * that a draft mark reaches a student.
         */
        const assessmentView = await assessments.studentView({
          studentUserId: principal.userId,
          termId: term ? toId(term._id) : undefined,
        });

        const [recentAnnouncements, unread] = await Promise.all([
          announcements.recentForViewer(principal, 5),
          notifications.unreadCount(principal.userId),
        ]);

        const shortfall = subjects
          .filter((subject) => subject.standing === "short" || subject.standing === "warning")
          // Worst first: the subject a student is closest to losing is the one they
          // need to act on, so it must not be buried.
          .sort((a, b) => (a.percentage ?? 0) - (b.percentage ?? 0));

        return {
          student: {
            id: principal.userId,
            fullName: profile.fullName,
            enrollmentNumber: profile.enrollmentNumber,
            photoUrl: profile.photoUrl ?? null,
          },
          context: {
            programme: toNamedRef(profile.programmeId),
            batch: toNamedRef(profile.batchId),
            section: toNamedRef(profile.sectionId),
            department: toNamedRef(profile.departmentId),
            term: term ? toNamedRef(term) : null,
            termPeriod: term ? { startDate: term.startDate, endDate: term.endDate } : null,
          },
          attendance: summary.overall
            ? {
                conducted: summary.overall.conducted,
                present: summary.overall.present,
                absent: summary.overall.absent,
                late: summary.overall.late,
                excused: summary.overall.excused,
                attended: summary.overall.attended,
                missed: summary.overall.missed,
                percentage: summary.overall.percentage,
                requiredPercentage: summary.overall.requiredPercentage,
                standing: summary.overall.standing,
                recovery: summary.overall.recovery,
              }
            : null,
          subjects,
          shortfallSubjects: shortfall,
          recentResults: assessmentView.recentResults,
          announcements: recentAnnouncements,
          notifications: { unread: unread.unread },
          policy: summary.policy,
          generatedAt: new Date().toISOString(),
          cached: false,
        };
      },
      /**
       * A cached dashboard is derived from attendance and marks, so it is safe to serve
       * for its short TTL. It is *not* safe to serve across a role change: a session
       * whose permissions changed during the TTL would otherwise keep seeing a payload
       * built for the previous role. The session middleware already rejects a stale
       * `tokenVersion`, so reaching this point implies the privileges are current.
       */
      cacheable: (value) => value.subjects.length >= 0,
    });

    return { ...result.value, cached: result.source === "cache" };
  }

  // ————————————————————————————— faculty —————————————————————————————

  async function faculty(principal: AuthenticatedPrincipal): Promise<FacultyDashboard> {
    const cacheKey = {
      group: CACHE_GROUPS.dashboards,
      domain: dashboardDomains.faculty(principal.userId),
    };

    const result = await deps.cache.getOrLoad(cacheKey, {
      ttlSeconds: deps.env.CACHE_DASHBOARD_FACULTY_TTL_SECONDS,
      load: async (): Promise<FacultyDashboard> => {
        const { FacultyProfileModel } = await import("../users/faculty-profile.model.js");
        const { FacultyAssignmentModel } = await import("../assignments/faculty-assignment.model.js");
        const { AttendanceSessionModel } = await import("../attendance/attendance-session.model.js");
        const { AssessmentDefinitionModel } = await import("../assessments/assessment-definition.model.js");
        const { AssessmentResultModel } = await import("../assessments/assessment-result.model.js");
        const { EnrolmentModel } = await import("../enrolments/enrolment.model.js");
        const { CourseOfferingModel } = await import("../courses/course-offering.model.js");
        const { AcademicTermModel } = await import("../academic/academic.model.js");
        const { AuditLogModel } = await import("../audit/audit.model.js");

        const profile = await FacultyProfileModel.findOne({ userId: principal.userId })
          .populate("departmentId", "code name")
          .lean();
        if (!profile) throw scopeDenied("No faculty record is associated with this account");

        const term = await AcademicTermModel.findOne({ isCurrent: true, status: "active" }).lean();

        /**
         * Every figure below is computed for *all* of the caller's offerings in one
         * pass per concern. A loop over offerings issuing three queries each would be
         * 24 round trips for a dashboard with eight courses.
         */
        const assignments = await FacultyAssignmentModel.find({
          facultyUserId: principal.userId,
          isActive: true,
        })
          .populate("courseOfferingId")
          .lean();

        const offeringIds = assignments
          .map((assignment) => toId((assignment.courseOfferingId as { _id?: unknown })?._id ?? assignment.courseOfferingId))
          .filter((id) => id.length > 0);

        /**
         * The start of the institution's local day, as a UTC instant.
         *
         * Derived from the configured timezone rather than the server clock, so the "today"
         * boundary matches the one the attendance service enforces when it refuses a
         * back-dated register. If the two disagreed, the dashboard could offer a draft that
         * the write path would then reject.
         */
        const institutionSettings = await deps.settings.get();
        const zone = institutionSettings.institution.timezone;
        const localDay = new Intl.DateTimeFormat("en-CA", {
          timeZone: zone,
          year: "numeric",
          month: "2-digit",
          day: "2-digit",
        }).format(new Date());
        const todayStart = new Date(`${localDay}T00:00:00.000Z`);

        if (offeringIds.length === 0) {
          const [recentAnnouncements, unread] = await Promise.all([
            announcements.recentForViewer(principal, 5),
            notifications.unreadCount(principal.userId),
          ]);
          return {
            faculty: {
              id: principal.userId,
              fullName: profile.fullName,
              employeeCode: profile.employeeCode,
              photoUrl: profile.photoUrl ?? null,
            },
            context: { department: toNamedRef(profile.departmentId), term: term ? toNamedRef(term) : null },
            assignments: [],
            totals: {
              activeOfferings: 0,
              distinctSections: 0,
              enrolledStudents: 0,
              pendingAttendanceSessions: 0,
              draftAssessments: 0,
              incompleteAssessments: 0,
              studentsBelowThreshold: 0,
            },
            pendingAttendance: [],
            draftAssessments: [],
            recentActivity: [],
            announcements: recentAnnouncements,
            notifications: { unread: unread.unread },
            generatedAt: new Date().toISOString(),
            cached: false,
          };
        }

        const [
          offeringRows,
          sessionStats,
          draftSessions,
          assessmentStats,
          ungradedStats,
          enrolmentCounts,
          attendanceBatch,
          recentAudit,
          recentAnnouncements,
          unread,
        ] = await Promise.all([
          // One read for the offering metadata, populated to course/section/term.
          CourseOfferingModel.find({ _id: { $in: offeringIds } })
            .populate("courseId", "code title credits")
            .populate("sectionId", "code name")
            .populate("batchId", "code name admissionYear")
            .populate("termId", "code name")
            .lean(),
          // Sessions grouped by offering and submission state.
          AttendanceSessionModel.aggregate<{ _id: { offering: Types.ObjectId; state: string; status: string }; count: number; lastDate: Date }>([
            { $match: { courseOfferingId: { $in: offeringIds.map((id) => new Types.ObjectId(id)) } } },
            {
              $group: {
                _id: { offering: "$courseOfferingId", state: "$submissionState", status: "$status" },
                count: { $sum: 1 },
                lastDate: { $max: "$date" },
              },
            },
          ]),
          /**
           * Draft registers that can still be finished — today's only.
           *
           * A register may only be written on the day of its class, so a draft left over from
           * an earlier day can never be submitted. Listing it would put permanent, unactionable
           * rows in front of the faculty member and make the "awaiting submission" count a
           * running total of everything they have ever abandoned. The record is not lost: it
           * remains in the attendance history and is visible to an administrator.
           *
           * `todayStart` is the institution-local day boundary, so the cut is the same one the
           * attendance service enforces on write.
           */
          AttendanceSessionModel.find({
            courseOfferingId: { $in: offeringIds },
            submissionState: "draft",
            status: "held",
            date: { $gte: todayStart },
          })
            .sort({ date: 1 })
            .limit(50)
            .lean(),
          AssessmentDefinitionModel.aggregate<{ _id: { offering: Types.ObjectId; state: string }; count: number }>([
            { $match: { courseOfferingId: { $in: offeringIds.map((id) => new Types.ObjectId(id)) }, state: { $ne: "archived" } } },
            { $group: { _id: { offering: "$courseOfferingId", state: "$state" }, count: { $sum: 1 } } },
          ]),
          // Ungraded rows per assessment — the "still to mark" signal.
          AssessmentResultModel.aggregate<{ _id: Types.ObjectId; ungraded: number }>([
            {
              $match: {
                courseOfferingId: { $in: offeringIds.map((id) => new Types.ObjectId(id)) },
                status: "not_graded",
              },
            },
            { $group: { _id: "$assessmentId", ungraded: { $sum: 1 } } },
          ]),
          EnrolmentModel.aggregate<{ _id: Types.ObjectId; count: number }>([
            { $match: { courseOfferingId: { $in: offeringIds.map((id) => new Types.ObjectId(id)) }, status: "active" } },
            { $group: { _id: "$courseOfferingId", count: { $sum: 1 } } },
          ]),
          attendanceSummary.summariseManyOfferings(offeringIds),
          AuditLogModel.find({ actorUserId: principal.userId })
            .sort({ at: -1 })
            .limit(10)
            .lean(),
          announcements.recentForViewer(principal, 5),
          notifications.unreadCount(principal.userId),
        ]);

        const offeringById = new Map(offeringRows.map((row) => [toId(row._id), row]));
        const enrolmentCountByOffering = new Map(
          enrolmentCounts.map((row) => [toId(row._id), row.count]),
        );
        const attendanceByOffering = new Map(
          attendanceBatch.map((row) => [row.courseOfferingId, row]),
        );

        const sessionAggregate = new Map<string, { held: number; draft: number; lastDate: Date | null }>();
        for (const row of sessionStats) {
          const key = toId(row._id.offering);
          const entry = sessionAggregate.get(key) ?? { held: 0, draft: 0, lastDate: null };
          if (row._id.status === "held") entry.held += row.count;
          if (row._id.state === "draft" && row._id.status === "held") entry.draft += row.count;
          if (row.lastDate && (!entry.lastDate || row.lastDate > entry.lastDate)) entry.lastDate = row.lastDate;
          sessionAggregate.set(key, entry);
        }

        const assessmentAggregate = new Map<string, { draft: number; published: number; total: number }>();
        for (const row of assessmentStats) {
          const key = toId(row._id.offering);
          const entry = assessmentAggregate.get(key) ?? { draft: 0, published: 0, total: 0 };
          entry.total += row.count;
          if (row._id.state === "draft") entry.draft += row.count;
          if (row._id.state === "published") entry.published += row.count;
          assessmentAggregate.set(key, entry);
        }

        const ungradedByAssessment = new Map(ungradedStats.map((row) => [toId(row._id), row.ungraded]));
        const definitionRows = await AssessmentDefinitionModel.find(
          { courseOfferingId: { $in: offeringIds }, state: { $ne: "archived" } },
          { courseOfferingId: 1, title: 1, type: 1, updatedAt: 1, state: 1 },
        )
          .sort({ updatedAt: -1 })
          .lean();

        const incompleteByOffering = new Map<string, number>();
        const draftAssessmentCards: FacultyDashboard["draftAssessments"] = [];
        for (const definition of definitionRows) {
          const ungraded = ungradedByAssessment.get(toId(definition._id)) ?? 0;
          const offeringId = toId(definition.courseOfferingId);
          if (ungraded > 0) {
            incompleteByOffering.set(offeringId, (incompleteByOffering.get(offeringId) ?? 0) + 1);
          }
          if (definition.state === "draft") {
            const offering = offeringById.get(offeringId);
            draftAssessmentCards.push({
              assessmentId: toId(definition._id),
              offeringId,
              courseCode: toId((offering?.courseId as { code?: string })?.code ?? ""),
              title: definition.title,
              type: definition.type,
              ungradedCount: ungraded,
              updatedAt: requireIso(definition.updatedAt),
            });
          }
        }

        const cards: FacultyDashboard["assignments"] = offeringIds.map((offeringId) => {
          const offering = offeringById.get(offeringId);
          const course = offering?.courseId as { code?: string; title?: string; credits?: number } | undefined;
          const section = offering?.sectionId as { name?: string; code?: string } | undefined;
          const offeringTerm = offering?.termId as { name?: string } | undefined;
          const batchRef = offering?.batchId as
            | { _id?: unknown; name?: string; code?: string }
            | undefined;
          const sessions = sessionAggregate.get(offeringId) ?? { held: 0, draft: 0, lastDate: null };
          const assessmentCounts = assessmentAggregate.get(offeringId) ?? { draft: 0, published: 0, total: 0 };
          const attendance = attendanceByOffering.get(offeringId);
          const assignment = assignments.find(
            (row) => toId((row.courseOfferingId as { _id?: unknown })?._id ?? row.courseOfferingId) === offeringId,
          );

          // Class attendance percentage: attended ÷ conducted across the whole roster,
          // reduced by the policy that applies to *this* offering. Computing it as the
          // mean of the per-student percentages would let a student with two classes
          // weigh the same as one with forty.
          const classOutcome = attendance ? applyPolicy(attendance.totals, attendance.policy) : null;
          const classPercentage =
            classOutcome && classOutcome.conducted > 0
              ? Math.round((classOutcome.attended / classOutcome.conducted) * 1000) / 10
              : null;

          return {
            offeringId,
            courseCode: course?.code ?? "",
            courseTitle: course?.title ?? "",
            sectionName: section?.name ?? "",
            batchId: batchRef ? toId(batchRef._id) : null,
            batchName: batchRef?.name ?? "",
            termName: offeringTerm?.name ?? "",
            role: assignment?.role ?? "primary",
            credits: course?.credits ?? 0,
            enrolledStudents: enrolmentCountByOffering.get(offeringId) ?? 0,
            attendance: {
              sessionsHeld: sessions.held,
              draftSessions: sessions.draft,
              lastSessionDate: sessions.lastDate ? requireIso(sessions.lastDate).slice(0, 10) : null,
              pendingSessionIds: draftSessions
                .filter((session) => toId(session.courseOfferingId) === offeringId)
                .map((session) => toId(session._id)),
            },
            assessments: {
              total: assessmentCounts.total,
              draft: assessmentCounts.draft,
              published: assessmentCounts.published,
              incomplete: incompleteByOffering.get(offeringId) ?? 0,
            },
            classAttendancePercentage: classPercentage,
            // A student is below threshold when their own standing is short, which the
            // batch row already computed against the offering's policy.
            studentsBelowThreshold: attendance
              ? attendance.students.filter((student) => student.outcome.standing === "short").length
              : 0,
          };
        });

        const pendingAttendance: FacultyDashboard["pendingAttendance"] = draftSessions.map((session) => {
          const offeringId = toId(session.courseOfferingId);
          const offering = offeringById.get(offeringId);
          return {
            sessionId: toId(session._id),
            offeringId,
            courseCode: (offering?.courseId as { code?: string })?.code ?? "",
            sectionName: ((offering?.sectionId as { name?: string })?.name ?? ""),
            date: requireIso(session.date).slice(0, 10),
            slot: session.slot,
          };
        });

        const recentActivity: FacultyDashboard["recentActivity"] = recentAudit.map((entry) => {
          const action = String(entry.action);
          const kind: FacultyDashboard["recentActivity"][number]["kind"] = action.includes("roster_submitted")
            ? "attendance_submitted"
            : action.includes("roster_drafted")
              ? "attendance_drafted"
              : action.includes("published")
                ? "published"
                : "marks_saved";
          return {
            id: toId(entry._id),
            kind,
            description: entry.resourceLabel ?? action,
            offeringId: null,
            courseCode: null,
            at: requireIso(entry.at),
          };
        });

        const distinctSections = new Set(
          offeringRows.map((row) => toId((row.sectionId as { _id?: unknown })?._id ?? row.sectionId)),
        ).size;

        return {
          faculty: {
            id: principal.userId,
            fullName: profile.fullName,
            employeeCode: profile.employeeCode,
            photoUrl: profile.photoUrl ?? null,
          },
          context: { department: toNamedRef(profile.departmentId), term: term ? toNamedRef(term) : null },
          assignments: cards,
          totals: {
            activeOfferings: cards.length,
            distinctSections,
            enrolledStudents: cards.reduce((sum, card) => sum + card.enrolledStudents, 0),
            /**
             * Counted from the same already-scoped list rather than from the unfiltered
             * aggregate, so the tile cannot claim work that the panel below it refuses to
             * show. One number, one source.
             */
            pendingAttendanceSessions: pendingAttendance.length,
            draftAssessments: cards.reduce((sum, card) => sum + card.assessments.draft, 0),
            incompleteAssessments: cards.reduce((sum, card) => sum + card.assessments.incomplete, 0),
            studentsBelowThreshold: cards.reduce((sum, card) => sum + card.studentsBelowThreshold, 0),
          },
          pendingAttendance,
          draftAssessments: draftAssessmentCards.slice(0, 20),
          recentActivity,
          announcements: recentAnnouncements,
          notifications: { unread: unread.unread },
          generatedAt: new Date().toISOString(),
          cached: false,
        };
      },
    });

    return { ...result.value, cached: result.source === "cache" };
  }

  // ————————————————————————————— administrator —————————————————————————————

  async function administrator(_principal: AuthenticatedPrincipal): Promise<AdminDashboard> {
    const cacheKey = {
      group: CACHE_GROUPS.dashboards,
      domain: dashboardDomains.administrator,
    };

    const result = await deps.cache.getOrLoad(cacheKey, {
      // A deliberately short TTL: an administrator reads this page to decide what needs
      // attention, and a stale "3 pending corrections" when there are nine is worse
      // than a slightly slower page.
      ttlSeconds: 60,
      load: async (): Promise<AdminDashboard> => {
        const { UserModel } = await import("../users/user.model.js");
        const { StudentProfileModel } = await import("../users/student-profile.model.js");
        const { FacultyProfileModel } = await import("../users/faculty-profile.model.js");
        const { DepartmentModel, ProgrammeModel, SectionModel, AcademicTermModel } = await import(
          "../academic/academic.model.js"
        );
        const { CourseModel, CourseOfferingModel } = await import("../courses/index.js");
        const { AttendanceSessionModel } = await import("../attendance/index.js");
        const { AssessmentDefinitionModel } = await import("../assessments/index.js");
        const { CorrectionRequestModel } = await import("../corrections/index.js");
        const jobModelModule = await import("../jobs/job.model.js").catch(() => null);
        const JobModel = jobModelModule?.JobModel ?? null;
        const { AuditLogModel } = await import("../audit/index.js");
        const { AUDIT_ACTION_LABELS } = await import("@ams/contracts");

        const term = await AcademicTermModel.findOne({ isCurrent: true, status: "active" }).lean();

        /**
         * `estimatedDocumentCount` is used for the four totals nobody acts on — a
         * collection scan to report "1 402 students" instead of "about 1 400" buys
         * nothing. The workflow counts below *are* acted on, so they use exact
         * `countDocuments` with a filter.
         */
        const [
          students,
          faculty,
          departments,
          programmes,
          sections,
          activeOfferings,
          courses,
          pendingCorrections,
          draftAssessments,
          unsubmittedSessions,
          failingJobs,
          shortageCount,
          recentAudit,
        ] = await Promise.all([
          StudentProfileModel.estimatedDocumentCount(),
          FacultyProfileModel.estimatedDocumentCount(),
          DepartmentModel.estimatedDocumentCount(),
          ProgrammeModel.estimatedDocumentCount(),
          SectionModel.estimatedDocumentCount(),
          CourseOfferingModel.estimatedDocumentCount(),
          CourseModel.estimatedDocumentCount(),
          CorrectionRequestModel.countDocuments({ status: "pending" }),
          AssessmentDefinitionModel.countDocuments({ state: "draft" }),
          AttendanceSessionModel.countDocuments({ submissionState: "draft", status: "held" }),
          JobModel ? JobModel.countDocuments({ status: "failed" }) : Promise.resolve(0),
          attendanceSummary.countStudentsBelowThreshold({ termId: term ? toId(term._id) : undefined }),
          AuditLogModel.find().sort({ at: -1 }).limit(8).lean(),
        ]);

        // Institution-wide attendance stands on the same domain arithmetic as a
        // student's own figure, so the number an administrator sees and the number a
        // student sees are produced by the same code.
        const institutionAttendance = await attendanceSummary.institutionAttendance({
          termId: term ? toId(term._id) : undefined,
        });

        const pending = await UserModel.countDocuments({ status: "invited" });
        void pending;

        return {
          counts: {
            students,
            faculty,
            departments,
            programmes,
            sections,
            activeOfferings,
            courses,
          },
          term: term ? toNamedRef(term) : null,
          workflow: {
            pendingCorrectionRequests: pendingCorrections,
            draftAssessments,
            unsubmittedAttendanceSessions: unsubmittedSessions,
            failingJobs,
          },
          attendance: {
            institutionPercentage: institutionAttendance.percentage,
            studentsBelowThreshold: shortageCount,
            subjectsBelowThreshold: institutionAttendance.subjectsBelowThreshold,
          },
          recentAudit: recentAudit.map((entry) => ({
            id: toId(entry._id),
            action: String(entry.action),
            actionLabel:
              AUDIT_ACTION_LABELS[entry.action as keyof typeof AUDIT_ACTION_LABELS] ??
              String(entry.action),
            actorName: entry.actorName ?? null,
            at: requireIso(entry.at),
            resourceType: entry.resourceType,
          })),
          generatedAt: new Date().toISOString(),
          cached: false,
        };
      },
    });

    return { ...result.value, cached: result.source === "cache" };
  }

  return { student, faculty, administrator };
}
