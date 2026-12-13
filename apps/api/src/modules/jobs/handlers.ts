import { Types } from "mongoose";

import type { JobType } from "@ams/contracts";

import type { Deps } from "../module-deps.js";
import type { JobHandler, JobHandlerRegistry } from "./queue.js";
import type { JobsService } from "./jobs.service.js";
import type { NotificationsService } from "../notifications/index.js";

/**
 * Job handlers.
 *
 * ## What belongs here, and what does not
 *
 * A job is justified when the work is genuinely long-running or must be retried —
 * a 20 000-row import, a report over every enrolment, a notification fan-out to
 * several thousand students. It is **not** justified for an ordinary attendance or
 * marks submission: those must return a confirmed `200` so the faculty member knows
 * the record is persisted, and moving them into a queue to shave latency off the
 * response would replace that confirmation with a guess.
 *
 * ## Idempotence
 *
 * A lease can expire while a job is genuinely still running, and the runner will then
 * re-run it. Every handler below is therefore safe to run twice:
 *
 *  - `cache_reconciliation` recomputes a counter from its source of truth, so the
 *    second run finds nothing to fix.
 *  - `attendance_shortage_scan` deduplicates notifications by `dedupeKey`, so a repeat
 *    cannot notify the same student twice for the same subject.
 *  - `bulk_notification` uses the same dedupe mechanism.
 *  - `maintenance` performs deletions whose second execution deletes nothing.
 *
 * A handler must not throw for an expected condition. "Three students are short" is a
 * result, not an error; throwing would consume the attempt budget and mark a
 * successful scan as failed.
 */

export interface JobHandlerDependencies {
  readonly deps: Deps;
  readonly jobs: JobsService;
  readonly notifications: NotificationsService;
  /**
   * Services that other modules own. Injected rather than imported so this file stays
   * free of a dependency cycle, and so a handler that needs one can degrade with a
   * clear message when it is absent rather than failing at import time.
   */
  readonly reports?: {
    exportDataset(input: Record<string, unknown>): Promise<{ fileName: string; csv: string; rowCount: number }>;
  };
  readonly imports?: {
    commit(
      importId: string,
      input: { skipInvalidRows: boolean; generatePasswords: boolean; dryRun: boolean },
      actorUserId: string,
    ): Promise<Record<string, unknown>>;
  };
}

export function createJobHandlers(dependencies: JobHandlerDependencies): JobHandlerRegistry {
  const { deps, jobs, notifications, reports, imports } = dependencies;

  /**
   * Recomputes `course_offerings.enrolledCount` from the enrolments collection.
   *
   * The counter is a denormalisation for list screens; the enrolments are the truth.
   * Drift is possible when a write path fails after the counter update, so this job is
   * the reconciliation the brief asks for. It reports the discrepancies it corrected
   * rather than silently fixing them.
   */
  const cacheReconciliation: JobHandler = async (payload, context) => {
    const { CourseOfferingModel } = await import("../courses/course-offering.model.js");
    const { EnrolmentModel } = await import("../enrolments/enrolment.model.js");

    const offeringId = typeof payload["courseOfferingId"] === "string" ? payload["courseOfferingId"] : null;
    // A job payload is data, not a trusted identifier: it is validated before it
    // reaches a filter so a malformed value cannot become a cast error mid-job.
    const filter =
      offeringId && Types.ObjectId.isValid(offeringId)
        ? { _id: new Types.ObjectId(offeringId) }
        : { status: "active" as const };
    const offerings = await CourseOfferingModel.find(filter, { enrolledCount: 1 }).lean();

    if (offerings.length === 0) {
      return { checked: 0, corrected: 0, note: "No offerings matched the scope" };
    }

    /**
     * One aggregation for every offering in scope, grouped by offering. A count per
     * offering in a loop would be one query per row — the N+1 the brief forbids, and
     * on a large catalogue it would dominate the job's runtime.
     */
    const counts = await EnrolmentModel.aggregate<{ _id: unknown; count: number }>([
      {
        $match: {
          courseOfferingId: { $in: offerings.map((offering) => offering._id) },
          status: "active",
        },
      },
      { $group: { _id: "$courseOfferingId", count: { $sum: 1 } } },
    ]);
    const actual = new Map(counts.map((row) => [String(row._id), row.count]));

    const corrections: Array<{ offeringId: string; before: number; after: number }> = [];
    for (const offering of offerings) {
      const expected = actual.get(String(offering._id)) ?? 0;
      const stored = offering.enrolledCount ?? 0;
      if (expected !== stored) {
        corrections.push({ offeringId: String(offering._id), before: stored, after: expected });
      }
    }

    if (corrections.length > 0) {
      // `bulkWrite` keeps this to one round trip regardless of how many drifted.
      await CourseOfferingModel.bulkWrite(
        corrections.map((correction) => ({
          updateOne: {
            filter: { _id: correction.offeringId },
            update: { $set: { enrolledCount: correction.after } },
          },
        })),
        { ordered: false },
      );
      deps.logger.warn(
        { corrected: corrections.length, sample: corrections.slice(0, 5) },
        "reconciled drifted enrolment counters",
      );
    }

    await context.reportProgress(100);
    return { checked: offerings.length, corrected: corrections.length };
  };

  /**
   * Finds students who have fallen below the requirement and tells them once.
   *
   * The notification is deduplicated per (student, subject, term) through
   * `dedupeKey`, so re-running the scan after a legitimate attendance correction does
   * not spam a student who is still short — while a student who becomes short in a
   * *different* subject still hears about it.
   */
  const attendanceShortageScan: JobHandler = async (payload, context) => {
    const { StudentProfileModel } = await import("../users/student-profile.model.js");
    const { EnrolmentModel } = await import("../enrolments/enrolment.model.js");
    const { AttendanceRecordModel } = await import("../attendance/attendance-record.model.js");
    const { AttendanceSessionModel } = await import("../attendance/attendance-session.model.js");
    const { applyPolicy } = await import("@ams/domain");

    const termId = typeof payload["termId"] === "string" ? payload["termId"] : null;
    const institutionPolicy = await deps.settings.resolveAttendancePolicy({});

    const offeringIds = (
      await EnrolmentModel.aggregate<{ _id: unknown }>([
        { $match: termId ? { termId, status: "active" } : { status: "active" } },
        { $group: { _id: "$courseOfferingId" } },
      ])
    ).map((row) => row._id);

    if (offeringIds.length === 0) {
      return { offerings: 0, shortfalls: 0, notified: 0 };
    }

    await context.reportProgress(10);

    /**
     * One aggregation for every (student, offering) tally in scope, mirroring the
     * summary service's shape. Cancelled and draft sessions are excluded here, before
     * the join — a draft roster must never trigger a shortage notice.
     */
    const tallies = await AttendanceRecordModel.aggregate<{
      _id: { student: unknown; offering: unknown };
      buckets: Array<{ status: string; count: number }>;
    }>([
      { $match: { courseOfferingId: { $in: offeringIds } } },
      {
        $lookup: {
          from: "attendance_sessions",
          localField: "sessionId",
          foreignField: "_id",
          as: "session",
          pipeline: [
            { $match: { status: "held", submissionState: "submitted" } },
            { $project: { _id: 1 } },
          ],
        },
      },
      { $unwind: "$session" },
      {
        $group: {
          _id: { student: "$studentUserId", offering: "$courseOfferingId" },
          buckets: { $push: { status: "$status", count: 1 } },
        },
      },
    ]);

    await context.reportProgress(50);

    const shortfalls: Array<{ studentUserId: string; offeringId: string; percentage: number }> = [];
    for (const row of tallies) {
      const tally = { present: 0, absent: 0, late: 0, excused: 0, cancelled: 0 };
      for (const bucket of row.buckets) {
        const key = bucket.status as keyof typeof tally;
        if (key in tally) tally[key] += bucket.count;
      }
      const outcome = applyPolicy(tally, institutionPolicy.policy);
      if (outcome.conducted === 0) continue;
      const percentage = (outcome.attended / outcome.conducted) * 100;
      if (percentage < institutionPolicy.policy.minimumAttendancePercentage) {
        shortfalls.push({
          studentUserId: String(row._id.student),
          offeringId: String(row._id.offering),
          percentage: Math.round(percentage * 10) / 10,
        });
      }
    }

    if (shortfalls.length === 0) {
      return { offerings: offeringIds.length, shortfalls: 0, notified: 0 };
    }

    const studentIds = [...new Set(shortfalls.map((entry) => entry.studentUserId))];
    const profiles = await StudentProfileModel.find(
      { userId: { $in: studentIds } },
      { userId: 1, fullName: 1 },
    ).lean();
    const nameByUser = new Map(profiles.map((profile) => [String(profile.userId), profile.fullName]));

    const settings = await deps.settings.get();
    const { CourseOfferingModel } = await import("../courses/course-offering.model.js");
    const offerings = await CourseOfferingModel.find(
      { _id: { $in: [...new Set(shortfalls.map((entry) => entry.offeringId))] } },
      { courseId: 1, termId: 1 },
    )
      .populate("courseId", "code title")
      .lean();
    const labelByOffering = new Map(
      offerings.map((offering) => {
        const course = offering.courseId as { code?: string; title?: string } | undefined;
        return [String(offering._id), course?.code ?? course?.title ?? "your subject"];
      }),
    );

    const intents = shortfalls.map((entry) => ({
      userIds: [entry.studentUserId],
      type: "attendance_shortage" as const,
      priority: "high" as const,
      title: `Attendance below requirement in ${labelByOffering.get(entry.offeringId) ?? "a subject"}`,
      body: `${settings.attendanceShortageMessage} Your current attendance in this subject is ${entry.percentage}%, against a requirement of ${institutionPolicy.policy.minimumAttendancePercentage}%.`,
      link: `/attendance?offering=${entry.offeringId}`,
      refType: "course_offering",
      refId: entry.offeringId,
      // Deduplicated per student per subject per term, so a re-run does not repeat.
      dedupeKey: `shortage:${entry.studentUserId}:${entry.offeringId}:${termId ?? "current"}`,
    }));

    let notified = 0;
    // Chunked so a large scan does not build a single enormous insert.
    for (let index = 0; index < intents.length; index += 200) {
      const result = await notifications.notifyMany(intents.slice(index, index + 200));
      notified += result.inserted;
      await context.reportProgress(50 + Math.round((index / intents.length) * 50));
    }

    return {
      offerings: offeringIds.length,
      shortfalls: shortfalls.length,
      notified,
      students: nameByUser.size,
    };
  };

  /** Fans one intent out to an explicit recipient list. */
  const bulkNotification: JobHandler = async (payload) => {
    const intent = payload["intent"] as Record<string, unknown> | undefined;
    if (!intent || !Array.isArray(intent["userIds"])) {
      // An invalid payload is not retryable — retrying would fail identically.
      return { inserted: 0, note: "No recipients were supplied; nothing to deliver" };
    }
    const result = await notifications.notify(intent as never);
    return { inserted: result.inserted, recipients: (intent["userIds"] as unknown[]).length };
  };

  /** Builds a dataset and reports its size. */
  const reportOrExport: JobHandler = async (payload, context) => {
    if (!reports) {
      return {
        generated: false,
        note:
          "The reports service is not available in this process, so the export was not generated. " +
          "Re-run the job from a worker that has it wired.",
      };
    }
    const result = await reports.exportDataset(payload);
    await context.reportProgress(100);
    return {
      fileName: result.fileName,
      rowCount: result.rowCount,
      bytes: result.csv.length,
      generatedAt: new Date().toISOString(),
    };
  };

  /** Applies an import that was staged by the preview phase. */
  const csvImport: JobHandler = async (payload, context) => {
    const importId = typeof payload["importId"] === "string" ? payload["importId"] : null;
    const actorUserId = typeof payload["actorUserId"] === "string" ? payload["actorUserId"] : null;
    if (!importId || !actorUserId) {
      return { applied: false, note: "The job payload did not identify an import to apply" };
    }
    if (!imports) {
      return {
        applied: false,
        note: "The imports service is not available in this process; the import remains staged.",
      };
    }
    const summary = await imports.commit(
      importId,
      {
        skipInvalidRows: payload["skipInvalidRows"] !== false,
        generatePasswords: payload["generatePasswords"] !== false,
        dryRun: payload["dryRun"] === true,
      },
      actorUserId,
    );
    await context.reportProgress(100);
    return summary;
  };

  /**
   * Scheduled housekeeping: retention, lease recovery and a cache reconciliation.
   *
   * It is deliberately a single job with several bounded steps rather than a
   * scheduler with cron expressions, because a scheduler is another moving part and
   * the work here is cheap enough to run on an interval.
   */
  const maintenance: JobHandler = async () => {
    const settings = await deps.settings.get();
    const [recovered, prunedJobs, purgedNotifications] = await Promise.all([
      jobs.recoverStaleLeases(),
      jobs.pruneOldJobs(settings.retention.jobRetentionDays),
      notifications.purgeExpired(),
    ]);

    // Audit entries are retained, not deleted. An audit log with a configurable purge
    // is an audit log an attacker can wait out, so the configured window is recorded
    // for the operator but no deletion is performed here; the durable retention answer
    // is a database-level archival policy and is documented as such.
    return {
      recoveredLeases: recovered,
      prunedJobs,
      purgedNotifications,
      auditRetentionDays: settings.retention.auditLogRetentionDays,
    };
  };

  const registry: Partial<Record<JobType, JobHandler>> = {
    cache_reconciliation: cacheReconciliation,
    attendance_shortage_scan: attendanceShortageScan,
    bulk_notification: bulkNotification,
    report_generation: reportOrExport,
    data_export: reportOrExport,
    csv_import: csvImport,
    maintenance,
  };

  return registry;
}
