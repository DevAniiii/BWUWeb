import { Types } from "mongoose";

import {
  DEFAULT_GRACE_MINUTES,
  DEFAULT_REMINDER_POLICY,
  deriveMonitoringStatus,
  dueReminderStage,
  isDailySummaryDue,
  isOutstanding,
  type MonitoringStatus,
} from "@ams/domain";

import { ClassOccurrenceModel } from "../timetable/class-occurrence.model.js";
import { NotificationModel } from "../notifications/notification.model.js";
import { CACHE_GROUPS, notificationDomains } from "../../infra/cache/domains.js";
import { toId, toIdOrNull } from "../../infra/serialisation.js";
import type { Deps } from "../module-deps.js";


export interface MonitoringRunResult {
  scanned: number;
  remindersSent: number;
  digestsSent: number;
  resolved: number;
  occurrencesGenerated: number;
  durationMs: number;
}

export interface FacultyMonitoringSummary {
  classes: MonitoringClassRow[];
  counts: {
    total: number;
    submitted: number;
    pending: number;
    drafts: number;
    upcoming: number;
    cancelled: number;
    awaitingSubmission: number;
  };
  summary: string;
}

export interface MonitoringClassRow {
  occurrenceId: string;
  courseOfferingId: string;
  courseCode: string;
  courseTitle: string;
  sectionName: string;
  date: string;
  startTime: string;
  endTime: string;
  period: string;
  room: string | null;
  status: MonitoringStatus;
  state: "scheduled" | "cancelled" | "rescheduled";
  attendanceSessionId: string | null;
  actionHref: string | null;
  actionLabel: string | null;
}

export interface MonitoringService {
  run(): Promise<MonitoringRunResult>;
  facultySummary(
    facultyUserId: string,
    range: { from: string; to: string; status?: MonitoringStatus; courseOfferingId?: string; sectionId?: string },
  ): Promise<FacultyMonitoringSummary>;
  resolveForOccurrence(occurrenceId: string): Promise<number>;
  resolveForSession(sessionId: string): Promise<number>;
}

const DEFAULT_UTC_OFFSET_MINUTES = 330;

export function createMonitoringService(deps: Deps): MonitoringService {
  function dateKey(date: Date): string {
    return date.toISOString().slice(0, 10);
  }

  function dateOf(value: string): Date {
    return new Date(`${value}T00:00:00.000Z`);
  }

  function addDays(date: Date, days: number): Date {
    return new Date(date.getTime() + days * 86_400_000);
  }

  async function offsetMinutes(): Promise<number> {
    try {
      const settings = await deps.settings.get();
      const known: Record<string, number> = {
        "Asia/Kolkata": 330,
        "Asia/Calcutta": 330,
        UTC: 0,
        "Etc/UTC": 0,
      };
      return known[settings.institution.timezone] ?? DEFAULT_UTC_OFFSET_MINUTES;
    } catch {
      return DEFAULT_UTC_OFFSET_MINUTES;
    }
  }

  async function localToday(): Promise<Date> {
    const offset = await offsetMinutes();
    return dateOf(new Date(Date.now() + offset * 60_000).toISOString().slice(0, 10));
  }

  async function policyOf(): Promise<{
    graceMinutes: number;
    firstReminderMinutes: number;
    secondReminderMinutes: number;
    dailySummaryTime: string;
    enabled: boolean;
    horizonDays: number;
  }> {
    try {
      const settings = await deps.settings.get();
      return {
        graceMinutes: settings.reminders.graceMinutes,
        firstReminderMinutes: settings.reminders.firstReminderMinutes,
        secondReminderMinutes: settings.reminders.secondReminderMinutes,
        dailySummaryTime: settings.reminders.dailySummaryTime,
        enabled: settings.reminders.enabled,
        horizonDays: settings.reminders.occurrenceHorizonDays,
      };
    } catch {
      return {
        graceMinutes: DEFAULT_GRACE_MINUTES,
        firstReminderMinutes: DEFAULT_REMINDER_POLICY.firstReminderMinutes,
        secondReminderMinutes: DEFAULT_REMINDER_POLICY.secondReminderMinutes,
        dailySummaryTime: DEFAULT_REMINDER_POLICY.dailySummaryTime,
        enabled: true,
        horizonDays: 28,
      };
    }
  }

  function actionFor(occurrence: {
    id: string;
    sessionId: string | null;
    offeringId: string;
    date: string;
    period: string;
    today: string;
  }): { href: string | null; label: string | null } {
    if (occurrence.date !== occurrence.today) {
      return { href: null, label: null };
    }
    if (occurrence.sessionId) {
      return {
        href: `/faculty/attendance?session=${occurrence.sessionId}`,
        label: "Continue draft",
      };
    }
    const params = new URLSearchParams({
      offering: occurrence.offeringId,
      date: occurrence.date,
      slot: occurrence.period,
    });
    return { href: `/faculty/attendance?${params.toString()}`, label: "Mark attendance" };
  }

  async function candidates(lookbackDays: number): Promise<
    Array<{
      occurrence: {
        _id: unknown;
        attendanceSessionId: unknown;
        courseOfferingId: unknown;
        courseId: unknown;
        sectionId: unknown;
        facultyUserId: unknown;
        scheduledDate: Date;
        scheduledStartTime: string;
        scheduledEndTime: string;
        period: string;
        state: "scheduled" | "cancelled" | "rescheduled";
      };
      sessionState: "none" | "draft" | "submitted";
    }>
  > {
    const today = await localToday();
    const from = addDays(today, -lookbackDays);

    const occurrences = await ClassOccurrenceModel.find({
      scheduledDate: { $gte: from, $lte: today },
      state: "scheduled",
    })
      .lean();

    if (occurrences.length === 0) return [];

    const sessionIds = occurrences
      .map((row) => toIdOrNull(row.attendanceSessionId))
      .filter((value): value is string => value !== null)
      .map((value) => new Types.ObjectId(value));

    const db = deps.mongo.connection.db;
    if (!db) throw new Error("Mongo connection is not ready");

    const sessions =
      sessionIds.length > 0
        ? await db
            .collection("attendance_sessions")
            .find({ _id: { $in: sessionIds } })
            .project({ submissionState: 1 })
            .toArray()
        : [];
    const stateById = new Map(sessions.map((row) => [toId(row["_id"]), row["submissionState"] as string]));

    return occurrences.map((row) => ({
      occurrence: row as never,
      sessionState: row.attendanceSessionId
        ? ((stateById.get(toId(row.attendanceSessionId)) as "draft" | "submitted" | undefined) ?? "none")
        : "none",
    }));
  }

  function reminderKey(userId: string, occurrenceId: string, stage: string): string {
    return `attendance:${userId}:${occurrenceId}:${stage}`;
  }

  async function insertNotification(document: Record<string, unknown>): Promise<boolean> {
    try {
      await NotificationModel.create(document);
      return true;
    } catch (error) {
      if ((error as { code?: number }).code === 11000) return false;
      throw error;
    }
  }

  return {
    async run() {
      const started = Date.now();
      const policy = await policyOf();
      if (!policy.enabled) {
        return {
          scanned: 0,
          remindersSent: 0,
          digestsSent: 0,
          resolved: 0,
          occurrencesGenerated: 0,
          durationMs: Date.now() - started,
        };
      }

      const now = new Date();
      const offset = await offsetMinutes();
      const nowLocal = await localToday();
      const today = nowLocal;

      const { generateOccurrences } = await import("../timetable/timetable.service.js").then(
        (module) => ({ generateOccurrences: createTimetableGenerator(deps) }),
      );
      const generated = await generateOccurrences(policy.horizonDays);

      const staleBefore = await localToday();
      const staleOccurrences = await ClassOccurrenceModel.find(
        { scheduledDate: { $lt: staleBefore } },
        { _id: 1 },
      )
        .limit(5000)
        .lean();
      let resolved = 0;
      if (staleOccurrences.length > 0) {
        const settled = await NotificationModel.updateMany(
          {
            occurrenceId: { $in: staleOccurrences.map((row) => new Types.ObjectId(toId(row._id))) },
            resolvedAt: null,
          },
          { $set: { resolvedAt: now, read: true, readAt: now } },
        );
        resolved += settled.modifiedCount ?? 0;
      }

      const rows = await candidates(0);
      const db = deps.mongo.connection.db;
      if (!db) throw new Error("Mongo connection is not ready");

      const courseIds = [...new Set(rows.map((row) => toId(row.occurrence.courseId)))];
      const sectionIds = [...new Set(rows.map((row) => toId(row.occurrence.sectionId)))];
      const courses = await db
        .collection("courses")
        .find({ _id: { $in: courseIds.map((id) => new Types.ObjectId(id)) } })
        .project({ code: 1, title: 1 })
        .toArray();
      const sections = await db
        .collection("sections")
        .find({ _id: { $in: sectionIds.map((id) => new Types.ObjectId(id)) } })
        .project({ name: 1, code: 1 })
        .toArray();
      const courseById = new Map(courses.map((row) => [toId(row["_id"]), row]));
      const sectionById = new Map(sections.map((row) => [toId(row["_id"]), row]));

      let remindersSent = 0;
      const outstandingByFaculty = new Map<string, MonitoringClassRow[]>();

      for (const { occurrence, sessionState } of rows) {
        const userId = toId(occurrence.facultyUserId);
        const occurrenceId = toId(occurrence._id);
        const date = dateKey(occurrence.scheduledDate);

        const monitoringInput = {
          occurrenceState: occurrence.state,
          date,
          startTime: occurrence.scheduledStartTime,
          endTime: occurrence.scheduledEndTime,
          sessionState,
          graceMinutes: policy.graceMinutes,
          now,
          utcOffsetMinutes: offset,
        } as const;

        const status = deriveMonitoringStatus(monitoringInput);

        if (status === "submitted") {
          const update = await NotificationModel.updateMany(
            { occurrenceId: new Types.ObjectId(occurrenceId), resolvedAt: null },
            { $set: { resolvedAt: now } },
          );
          resolved += update.modifiedCount ?? 0;
          continue;
        }

        if (status === "cancelled" || status === "rescheduled") continue;

        if (isOutstanding(status)) {
          const course = courseById.get(toId(occurrence.courseId));
          const section = sectionById.get(toId(occurrence.sectionId));
          const action = actionFor({
            id: occurrenceId,
            sessionId: toIdOrNull(occurrence.attendanceSessionId),
            offeringId: toId(occurrence.courseOfferingId),
            date,
            period: occurrence.period,
            today: dateKey(today),
          });

          const row: MonitoringClassRow = {
            occurrenceId,
            courseOfferingId: toId(occurrence.courseOfferingId),
            courseCode: String(course?.["code"] ?? ""),
            courseTitle: String(course?.["title"] ?? ""),
            sectionName: String(section?.["name"] ?? section?.["code"] ?? ""),
            date,
            startTime: occurrence.scheduledStartTime,
            endTime: occurrence.scheduledEndTime,
            period: occurrence.period,
            room: null,
            status,
            state: occurrence.state,
            attendanceSessionId: toIdOrNull(occurrence.attendanceSessionId),
            actionHref: action.href,
            actionLabel: action.label,
          };
          const existing = outstandingByFaculty.get(userId) ?? [];
          existing.push(row);
          outstandingByFaculty.set(userId, existing);
        }

        const stage = dueReminderStage(
          monitoringInput,
          {
            firstReminderMinutes: policy.firstReminderMinutes,
            secondReminderMinutes: policy.secondReminderMinutes,
            dailySummaryTime: policy.dailySummaryTime,
          },
        );
        if (!stage) continue;

        const dedupeKey = reminderKey(userId, occurrenceId, stage);

        const course = courseById.get(toId(occurrence.courseId));
        const section = sectionById.get(toId(occurrence.sectionId));
        const action = actionFor({
          id: occurrenceId,
          sessionId: toIdOrNull(occurrence.attendanceSessionId),
          offeringId: toId(occurrence.courseOfferingId),
          date,
          period: occurrence.period,
          today: dateKey(nowLocal),
        });

        const subject = String(course?.["title"] ?? "your class");
        const sectionName = String(section?.["name"] ?? section?.["code"] ?? "");
        const window = `${occurrence.scheduledStartTime}–${occurrence.scheduledEndTime}`;

        const inserted = await insertNotification({
          userId: new Types.ObjectId(userId),
          type: "attendance_reminder",
          priority: stage === "second" ? "high" : "normal",
          title: status === "draft" ? "Draft attendance not submitted" : "Attendance submission pending",
          body:
            status === "draft"
              ? `Attendance for ${subject}${sectionName ? `, ${sectionName}` : ""}, scheduled ${window} on ${date}, is saved as a draft and has not been submitted. Students cannot see a draft.`
              : `Attendance for ${subject}${sectionName ? `, ${sectionName}` : ""}, scheduled ${window} on ${date}, has not been submitted. Please complete the attendance record.`,
          link: action.href,
          refType: "class_occurrence",
          refId: new Types.ObjectId(occurrenceId),
          occurrenceId: new Types.ObjectId(occurrenceId),
          attendanceSessionId: occurrence.attendanceSessionId
            ? new Types.ObjectId(toId(occurrence.attendanceSessionId))
            : null,
          reminderStage: stage,
          dedupeKey,
          read: false,
          readAt: null,
          resolvedAt: null,
          expiresAt: new Date(Date.now() + 30 * 86_400_000),
        });

        if (inserted) remindersSent += 1;
      }

      let digestsSent = 0;
      for (const [userId, outstanding] of outstandingByFaculty) {
        const lastSummary = await NotificationModel.findOne(
          { userId: new Types.ObjectId(userId), type: "attendance_digest" },
          { createdAt: 1 },
        )
          .sort({ createdAt: -1 })
          .lean();
        const lastSummaryDate = lastSummary
          ? dateKey(new Date(new Date(lastSummary.createdAt).getTime() + offset * 60_000))
          : null;

        const { due } = isDailySummaryDue(
          {
            now,
            utcOffsetMinutes: offset,
            lastSummaryDate,
            outstandingCount: outstanding.length,
          },
          {
            firstReminderMinutes: policy.firstReminderMinutes,
            secondReminderMinutes: policy.secondReminderMinutes,
            dailySummaryTime: policy.dailySummaryTime,
          },
        );
        if (!due) continue;

        const subjects = [...new Set(outstanding.map((row) => row.courseTitle))].slice(0, 6);
        const digestKey = `attendance-digest:${userId}:${dateKey(today)}`;
        const inserted = await insertNotification({
          userId: new Types.ObjectId(userId),
          type: "attendance_digest",
          priority: "normal",
          title: `${outstanding.length} attendance ${outstanding.length === 1 ? "register" : "registers"} still pending`,
          body: `Still to submit: ${subjects.join("; ")}${subjects.length < outstanding.length ? `, and ${outstanding.length - subjects.length} more` : ""}. Open the attendance dashboard to clear them.`,
          link: "/faculty",
          refType: "attendance_digest",
          refId: null,
          occurrenceId: null,
          attendanceSessionId: null,
          reminderStage: "daily",
          dedupeKey: digestKey,
          read: false,
          readAt: null,
          resolvedAt: null,
          expiresAt: new Date(Date.now() + 30 * 86_400_000),
        });
        if (inserted) {
          digestsSent += 1;
          await deps.cache
            .invalidate({ groups: [CACHE_GROUPS.notifications] })
            .catch(() => undefined);
        }
      }

      if (remindersSent > 0 || digestsSent > 0) {
        await deps.cache.invalidate({ groups: [CACHE_GROUPS.notifications] }).catch(() => undefined);
      }

      const result: MonitoringRunResult = {
        scanned: rows.length,
        remindersSent,
        digestsSent,
        resolved,
        occurrencesGenerated: generated.created,
        durationMs: Date.now() - started,
      };

      deps.logger.info(result, "attendance monitoring pass completed");
      return result;
    },

    async facultySummary(facultyUserId, range) {
      const db = deps.mongo.connection.db;
      if (!db) throw new Error("Mongo connection is not ready");

      const filter: Record<string, unknown> = {
        facultyUserId: new Types.ObjectId(facultyUserId),
        scheduledDate: { $gte: dateOf(range.from), $lte: dateOf(range.to) },
      };
      const offeringId = toIdOrNull(range.courseOfferingId);
      if (offeringId) filter["courseOfferingId"] = new Types.ObjectId(offeringId);
      const sectionId = toIdOrNull(range.sectionId);
      if (sectionId) filter["sectionId"] = new Types.ObjectId(sectionId);

      const occurrences = await ClassOccurrenceModel.find(filter)
        .sort({ scheduledDate: 1, scheduledStartTime: 1 })
        .lean();

      const policy = await policyOf();
      const offset = await offsetMinutes();
      const now = new Date();
      const todayLocal = dateOf(new Date(now.getTime() + offset * 60_000).toISOString().slice(0, 10));

      const sessionIds = occurrences
        .map((row) => toIdOrNull(row.attendanceSessionId))
        .filter((value): value is string => value !== null)
        .map((value) => new Types.ObjectId(value));
      const sessions =
        sessionIds.length > 0
          ? await db
              .collection("attendance_sessions")
              .find({ _id: { $in: sessionIds } })
              .project({ submissionState: 1 })
              .toArray()
          : [];
      const stateById = new Map(sessions.map((row) => [toId(row["_id"]), row["submissionState"] as string]));

      const courseIds = [...new Set(occurrences.map((row) => toId(row.courseId)))];
      const sectionIds = [...new Set(occurrences.map((row) => toId(row.sectionId)))];
      const [courses, sections] = await Promise.all([
        db
          .collection("courses")
          .find({ _id: { $in: courseIds.map((id) => new Types.ObjectId(id)) } })
          .project({ code: 1, title: 1 })
          .toArray(),
        db
          .collection("sections")
          .find({ _id: { $in: sectionIds.map((id) => new Types.ObjectId(id)) } })
          .project({ name: 1, code: 1 })
          .toArray(),
      ]);
      const courseById = new Map(courses.map((row) => [toId(row["_id"]), row]));
      const sectionById = new Map(sections.map((row) => [toId(row["_id"]), row]));

      const classes: MonitoringClassRow[] = occurrences.map((row) => {
        const sessionState = row.attendanceSessionId
          ? ((stateById.get(toId(row.attendanceSessionId)) as "draft" | "submitted" | undefined) ?? "none")
          : "none";
        const status = deriveMonitoringStatus({
          occurrenceState: row.state,
          date: dateKey(row.scheduledDate),
          startTime: row.scheduledStartTime,
          endTime: row.scheduledEndTime,
          sessionState,
          graceMinutes: policy.graceMinutes,
          now,
          utcOffsetMinutes: offset,
        });
        const action =
          status === "cancelled" || status === "rescheduled"
            ? { href: null, label: null }
            : actionFor({
                id: toId(row["_id"]),
                sessionId: toIdOrNull(row.attendanceSessionId),
                offeringId: toId(row.courseOfferingId),
                date: dateKey(row.scheduledDate),
                period: row.period,
                today: dateKey(todayLocal),
              });

        const course = courseById.get(toId(row.courseId));
        const section = sectionById.get(toId(row.sectionId));

        return {
          occurrenceId: toId(row["_id"]),
          courseOfferingId: toId(row.courseOfferingId),
          courseCode: String(course?.["code"] ?? ""),
          courseTitle: String(course?.["title"] ?? ""),
          sectionName: String(section?.["name"] ?? section?.["code"] ?? ""),
          date: dateKey(row.scheduledDate),
          startTime: row.scheduledStartTime,
          endTime: row.scheduledEndTime,
          period: row.period,
          room: row.room ?? null,
          status,
          state: row.state,
          attendanceSessionId: toIdOrNull(row.attendanceSessionId),
          actionHref: action.href,
          actionLabel: action.label,
        };
      });

      const filtered = range.status
        ? classes.filter((row) => row.status === range.status)
        : classes;

      const counts = {
        total: classes.length,
        submitted: classes.filter((row) => row.status === "submitted").length,
        pending: classes.filter((row) => row.status === "pending").length,
        drafts: classes.filter((row) => row.status === "draft").length,
        upcoming: classes.filter((row) => row.status === "upcoming").length,
        cancelled: classes.filter((row) => row.status === "cancelled" || row.status === "rescheduled").length,
        awaitingSubmission: classes.filter((row) => row.status === "awaiting_submission").length,
      };

      return { classes: filtered, counts, summary: buildSummary(counts, filtered) };
    },

    async resolveForOccurrence(occurrenceId) {
      const result = await NotificationModel.updateMany(
        { occurrenceId: new Types.ObjectId(occurrenceId), resolvedAt: null },
        { $set: { resolvedAt: new Date() } },
      );
      if ((result.modifiedCount ?? 0) > 0) {
        await deps.cache.invalidate({ groups: [CACHE_GROUPS.notifications] }).catch(() => undefined);
      }
      return result.modifiedCount ?? 0;
    },

    async resolveForSession(sessionId) {
      const result = await NotificationModel.updateMany(
        { attendanceSessionId: new Types.ObjectId(sessionId), resolvedAt: null },
        { $set: { resolvedAt: new Date() } },
      );
      if ((result.modifiedCount ?? 0) > 0) {
        await deps.cache.invalidate({ groups: [CACHE_GROUPS.notifications] }).catch(() => undefined);
      }
      return result.modifiedCount ?? 0;
    },
  };
}

function createTimetableGenerator(deps: Deps): (horizonDays: number) => Promise<{ created: number }> {
  return async (horizonDays: number) => {
    const { createTimetableService } = await import("../timetable/timetable.service.js");
    return createTimetableService(deps).generateOccurrences(horizonDays);
  };
}

function buildSummary(
  counts: {
    pending: number;
    drafts: number;
    awaitingSubmission: number;
    upcoming: number;
    submitted: number;
    cancelled: number;
    total: number;
  },
  classes: ReadonlyArray<MonitoringClassRow>,
): string {
  const scheduled = counts.total - counts.cancelled;

  if (scheduled === 0) {
    return counts.cancelled > 0
      ? "Every class today was cancelled."
      : "No classes are scheduled for today.";
  }

  const owed = counts.pending + counts.drafts;
  const classNoun = scheduled === 1 ? "class" : "classes";

  if (owed === 0 && counts.awaitingSubmission === 0) {
    const remaining = counts.upcoming;
    if (remaining > 0) {
      return `You have ${scheduled} ${classNoun} today. ${counts.submitted} ${counts.submitted === 1 ? "register is" : "registers are"} submitted; ${remaining} still to come.`;
    }
    return `You have ${scheduled} ${classNoun} today, and every register is submitted.`;
  }

  const names = [
    ...new Set(
      classes
        .filter((row) => row.status === "pending" || row.status === "draft")
        .map((row) => row.courseTitle),
    ),
  ].filter(Boolean).slice(0, 3);

  const owedNoun = owed === 1 ? "register" : "registers";
  const named =
    names.length > 0
      ? ` ${names.join(", ")} ${names.length === 1 ? "is" : "are"} still to submit.`
      : "";
  const draftNote =
    counts.drafts > 0
      ? ` ${counts.drafts} ${counts.drafts === 1 ? "is a draft" : "are drafts"} and not yet submitted.`
      : "";

  return `You have ${scheduled} ${classNoun} today. ${owed} attendance ${owedNoun} still to submit.${named}${draftNote}`;
}
