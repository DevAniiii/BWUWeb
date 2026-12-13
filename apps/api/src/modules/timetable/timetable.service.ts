import { Types } from "mongoose";

import { deriveMonitoringStatus } from "@ams/domain";

import { generateOccurrencesForWindow } from "./occurrence-generator.js";

import {
  academicRuleViolation,
  conflict,
  notFound,
  validationError,
} from "../../infra/errors/app-error.js";
import { toId, toIdOrNull } from "../../infra/serialisation.js";
import { ClassOccurrenceModel } from "./class-occurrence.model.js";
import { CalendarEntryModel, TimetableEntryModel } from "./timetable.model.js";
import type { TimetableEntryFields } from "./timetable.model.js";
import type { Deps } from "../module-deps.js";

/**
 * Timetable administration and class-occurrence generation.
 *
 * ## The two responsibilities, and why they are one service
 *
 * Whenever a timetable rule changes, the occurrences it produced must change with it. Keeping
 * "edit the rule" and "regenerate the instances" in one place means they cannot drift; if
 * they lived apart, some caller would eventually update a rule and forget to regenerate, and
 * the monitoring service would chase faculty for classes that no longer exist.
 *
 * ## The rule that protects history
 *
 * Occurrences are regenerated only **from today forward**, and only those that are still
 * untouched — no attendance session, still `scheduled`, and not yet in the past. An
 * occurrence that has been cancelled, rescheduled, marked, or that has already happened is
 * never rewritten. That is what makes "changing next month's timetable" safe.
 */

export interface TimetableView {
  id: string;
  courseOfferingId: string;
  courseCode: string;
  courseTitle: string;
  sectionId: string;
  sectionName: string;
  facultyUserId: string;
  facultyName: string;
  dayOfWeek: number;
  startTime: string;
  endTime: string;
  period: string;
  room: string | null;
  effectiveFrom: string;
  effectiveTo: string;
  status: "active" | "archived";
  /** How many occurrences this rule currently generates. */
  occurrenceCount: number;
}

export interface CreateTimetableEntryInput {
  courseOfferingId: string;
  dayOfWeek: number;
  startTime: string;
  endTime: string;
  period: string;
  effectiveFrom: string;
  effectiveTo: string;
  room?: string | null;
  /** Overrides the offering's instructor for this slot (e.g. a guest lecturer). */
  facultyUserId?: string | null;
}

export interface UpdateTimetableEntryInput extends Partial<CreateTimetableEntryInput> {
  reason?: string;
}

export interface ClassOccurrenceView {
  id: string;
  courseOfferingId: string;
  courseCode: string;
  courseTitle: string;
  sectionId: string;
  sectionName: string;
  facultyUserId: string;
  facultyName: string;
  date: string;
  startTime: string;
  endTime: string;
  period: string;
  room: string | null;
  state: "scheduled" | "cancelled" | "rescheduled";
  cancellationReason: string | null;
  attendanceSessionId: string | null;
  submissionState: "none" | "draft" | "submitted";
  monitoringStatus: string;
  canMark: boolean;
}

export interface TimetableService {
  list(query: { termId?: string; sectionId?: string; facultyUserId?: string }): Promise<TimetableView[]>;
  create(input: CreateTimetableEntryInput, actorUserId: string): Promise<TimetableView>;
  update(id: string, input: UpdateTimetableEntryInput, actorUserId: string): Promise<TimetableView>;
  archive(id: string, reason: string, actorUserId: string): Promise<void>;
  /** Cancels one occurrence — a single class called off, not the weekly rule. */
  cancelOccurrence(
    id: string,
    reason: string,
    actorUserId: string,
  ): Promise<ClassOccurrenceView>;
  /** Moves one occurrence to a new date and time, leaving a trail of both records. */
  rescheduleOccurrence(
    id: string,
    input: { date: string; startTime: string; endTime: string; period: string; reason: string },
    actorUserId: string,
  ): Promise<{ original: ClassOccurrenceView; replacement: ClassOccurrenceView }>;
  /** Materialises occurrences for every active rule over the coming window. */
  generateOccurrences(horizonDays: number): Promise<{ created: number; scanned: number }>;
  /** Occurrences for one faculty member across a date range, with derived status. */
  occurrencesForFaculty(
    facultyUserId: string,
    range: { from: string; to: string; courseOfferingId?: string; sectionId?: string },
  ): Promise<ClassOccurrenceView[]>;
  /** Occurrences for one student's enrolled offerings, for the student portal. */
  occurrencesForStudent(
    studentUserId: string,
    range: { from: string; to: string },
  ): Promise<ClassOccurrenceView[]>;
  /** Calendar entries (holidays, non-working days). */
  listCalendar(range: { from: string; to: string }): Promise<CalendarView[]>;
  upsertCalendar(
    input: {
      date: string;
      name: string;
      kind: "holiday" | "non_working" | "exam" | "event";
      scope: "institution" | "department" | "programme";
      scopeRefId?: string | null;
      suspendsClasses: boolean;
      note?: string | null;
    },
    actorUserId: string,
  ): Promise<CalendarView>;
  deleteCalendar(id: string): Promise<void>;
}

export interface CalendarView {
  id: string;
  date: string;
  name: string;
  kind: string;
  scope: string;
  scopeRefId: string | null;
  suspendsClasses: boolean;
  note: string | null;
}

/** The institution's UTC offset, from settings, defaulting to IST. */
const DEFAULT_UTC_OFFSET_MINUTES = 330;

export function createTimetableService(deps: Deps): TimetableService {
  function oid(value: string | null | undefined): Types.ObjectId | null {
    return toIdOrNull(value) as Types.ObjectId | null;
  }

  /** "YYYY-MM-DD" for a UTC-midnight date, read back without timezone drift. */
  function dateKey(date: Date): string {
    return date.toISOString().slice(0, 10);
  }

  /** Parses "YYYY-MM-DD" into a UTC-midnight instant. */
  function dateOf(value: string): Date {
    return new Date(`${value}T00:00:00.000Z`);
  }

  function addDays(date: Date, days: number): Date {
    return new Date(date.getTime() + days * 86_400_000);
  }

  /** Day of week for a UTC-midnight date, in the institution timezone. */
  function dayOfWeekOf(date: Date, utcOffsetMinutes: number): number {
    return new Date(date.getTime() + utcOffsetMinutes * 60_000).getUTCDay();
  }

  /** The institution's offset, read from settings once per operation. */
  async function offsetMinutes(): Promise<number> {
    try {
      const settings = await deps.settings.get();
      const timezone = settings.institution.timezone;
      // A fixed offset table keeps the domain pure and covers the configured values.
      const known: Record<string, number> = {
        "Asia/Kolkata": 330,
        "Asia/Calcutta": 330,
        UTC: 0,
        "Etc/UTC": 0,
      };
      return known[timezone] ?? DEFAULT_UTC_OFFSET_MINUTES;
    } catch {
      return DEFAULT_UTC_OFFSET_MINUTES;
    }
  }

  /**
   * Reads the offering, section and faculty labels needed for a timetable row.
   *
   * A single aggregation with `$lookup` rather than N+1 reads, because the list endpoint
   * returns every entry for a term at once.
   */
  async function decorate(rows: ReadonlyArray<TimetableEntryFields & { _id: unknown }>): Promise<TimetableView[]> {
    if (rows.length === 0) return [];
    const db = deps.mongo.connection.db;
    if (!db) throw new Error("Mongo connection is not ready");

    const offeringIds = [...new Set(rows.map((row) => toId(row.courseOfferingId)))].map(
      (value) => new Types.ObjectId(value),
    );
    const offerings = await db
      .collection("course_offerings")
      .find({ _id: { $in: offeringIds } })
      .project({ courseId: 1, sectionId: 1 })
      .toArray();
    const courseIds = [...new Set(offerings.map((row) => toId(row["courseId"])))].map(
      (value) => new Types.ObjectId(value),
    );
    const sectionIds = [...new Set(offerings.map((row) => toId(row["sectionId"])))].map(
      (value) => new Types.ObjectId(value),
    );
    const facultyIds = [...new Set(rows.map((row) => toId(row.facultyUserId)))].map(
      (value) => new Types.ObjectId(value),
    );

    const [courses, sections, faculty] = await Promise.all([
      db.collection("courses").find({ _id: { $in: courseIds } }).project({ code: 1, title: 1 }).toArray(),
      db.collection("sections").find({ _id: { $in: sectionIds } }).project({ name: 1, code: 1 }).toArray(),
      db.collection("users").find({ _id: { $in: facultyIds } }).project({ name: 1 }).toArray(),
    ]);

    const courseById = new Map(courses.map((row) => [toId(row["_id"]), row]));
    const sectionById = new Map(sections.map((row) => [toId(row["_id"]), row]));
    const facultyById = new Map(faculty.map((row) => [toId(row["_id"]), row]));
    const offeringById = new Map(offerings.map((row) => [toId(row["_id"]), row]));

    const counts = await ClassOccurrenceModel.aggregate<{ _id: unknown; count: number }>([
      {
        $match: {
          timetableEntryId: {
            $in: rows.map((row) => new Types.ObjectId(toId(row["_id"]))),
          },
          state: "scheduled",
          scheduledDate: { $gte: new Date(new Date().toISOString().slice(0, 10)) },
        },
      },
      { $group: { _id: "$timetableEntryId", count: { $sum: 1 } } },
    ]);
    const countById = new Map(counts.map((row) => [toId(row["_id"]), row.count]));

    return rows.map((row) => {
      const offering = offeringById.get(toId(row.courseOfferingId));
      const course = offering ? courseById.get(toId(offering["courseId"])) : undefined;
      const section = offering ? sectionById.get(toId(offering["sectionId"])) : undefined;
      const person = facultyById.get(toId(row.facultyUserId));
      return {
        id: toId(row["_id"]),
        courseOfferingId: toId(row.courseOfferingId),
        courseCode: String(course?.["code"] ?? ""),
        courseTitle: String(course?.["title"] ?? ""),
        sectionId: toId(row.sectionId),
        sectionName: String(section?.["name"] ?? section?.["code"] ?? ""),
        facultyUserId: toId(row.facultyUserId),
        facultyName: String(person?.["name"] ?? ""),
        dayOfWeek: row.dayOfWeek,
        startTime: row.startTime,
        endTime: row.endTime,
        period: row.period,
        room: row.room ?? null,
        effectiveFrom: dateKey(row.effectiveFrom),
        effectiveTo: dateKey(row.effectiveTo),
        status: row.status,
        occurrenceCount: countById.get(toId(row["_id"])) ?? 0,
      };
    });
  }

  /**
   * Rejects a rule that would double-book a person or a room.
   *
   * Two checks are made, and neither can be expressed as a unique index because both depend
   * on *overlapping time ranges* rather than equality:
   *
   *  - **Faculty**: one person cannot teach two classes at once. This is the conflict that
   *    actually matters, because the monitoring service would otherwise chase them for two
   *    simultaneous registers.
   *  - **Section**: one group of students cannot be in two rooms. The unique slot index
   *    catches the same *period*, but not two rules with different period labels and
   *    overlapping clock times.
   *
   * A clash is only a clash when the rules are active, share a term, share the day, and
   * their effective windows overlap.
   */
  async function assertNoConflict(
    candidate: {
      facultyUserId: Types.ObjectId;
      sectionId: Types.ObjectId;
      termId: Types.ObjectId;
      dayOfWeek: number;
      startTime: string;
      endTime: string;
      effectiveFrom: Date;
      effectiveTo: Date;
      excludeId?: Types.ObjectId | null;
    },
    message: (detail: string) => string,
  ): Promise<void> {
    const existing = await TimetableEntryModel.find(
      {
        status: "active",
        termId: candidate.termId,
        dayOfWeek: candidate.dayOfWeek,
        ...(candidate.excludeId ? { _id: { $ne: candidate.excludeId } } : {}),
        $or: [
          { facultyUserId: candidate.facultyUserId },
          { sectionId: candidate.sectionId },
        ],
        // Effective windows overlap when neither ends before the other begins.
        effectiveFrom: { $lte: candidate.effectiveTo },
        effectiveTo: { $gte: candidate.effectiveFrom },
      },
      { facultyUserId: 1, sectionId: 1, startTime: 1, endTime: 1, period: 1 },
    ).lean();

    for (const row of existing) {
      const overlaps = candidate.startTime < row.endTime && row.startTime < candidate.endTime;
      if (!overlaps) continue;
      const sameFaculty = toId(row.facultyUserId) === toId(candidate.facultyUserId);
      throw conflict(
        message(
          sameFaculty
            ? `the instructor is already teaching ${row.period} (${row.startTime}–${row.endTime}) on that day`
            : `the section already has ${row.period} (${row.startTime}–${row.endTime}) on that day`,
        ),
      );
    }
  }

  /**
   * Generates occurrences for a window.
   *
   * Idempotent by construction: the unique `{ offering, date, period }` index means a second
   * run inserts nothing, so this can safely run on every boot, after every timetable edit,
   * and on a schedule without producing duplicates.
   *
   * Holidays are **skipped rather than generated-and-cancelled**, so a class never appears to
   * have existed on a day the institution was closed.
   */
  async function generateOccurrences(horizonDays: number): Promise<{ created: number; scanned: number }> {
    const offset = await offsetMinutes();
    const today = dateOf(new Date(Date.now() + offset * 60_000).toISOString().slice(0, 10));
    return generateOccurrencesForWindow({
      from: today,
      to: addDays(today, horizonDays),
      utcOffsetMinutes: offset,
      logger: deps.logger,
    });
  }

  return {
    async list(query) {
      const filter: Record<string, unknown> = { status: "active" };
      const termId = oid(query.termId);
      if (termId) filter["termId"] = termId;
      const sectionId = oid(query.sectionId);
      if (sectionId) filter["sectionId"] = sectionId;
      const facultyUserId = oid(query.facultyUserId);
      if (facultyUserId) filter["facultyUserId"] = facultyUserId;

      const rows = await TimetableEntryModel.find(filter)
        .sort({ dayOfWeek: 1, startTime: 1 })
        .lean();
      return decorate(rows as Array<TimetableEntryFields & { _id: unknown }>);
    },

    async create(input, actorUserId) {
      if (input.startTime >= input.endTime) {
        throw validationError("A class must end after it starts", [
          { path: "endTime", code: "custom", message: "The end time must be later than the start time" },
        ]);
      }
      if (input.effectiveFrom > input.effectiveTo) {
        throw validationError("The effective range is inverted", [
          { path: "effectiveTo", code: "custom", message: "The end date must not precede the start date" },
        ]);
      }

      const offering = await deps.mongo.connection.db
        ?.collection("course_offerings")
        .findOne({ _id: new Types.ObjectId(input.courseOfferingId) });
      if (!offering) throw notFound("Course offering", input.courseOfferingId);

      // The instructor defaults to the offering's assigned faculty, so the common case needs
      // no extra choice and a slot cannot exist without somebody responsible for it.
      let facultyUserId = oid(input.facultyUserId);
      if (!facultyUserId) {
        const assignment = await deps.mongo.connection.db
          ?.collection("faculty_assignments")
          .findOne(
            { courseOfferingId: offering["_id"], role: "primary", status: "active" },
            { projection: { facultyUserId: 1 } },
          );
        facultyUserId = oid(assignment ? toId(assignment["facultyUserId"]) : null);
      }
      if (!facultyUserId) {
        throw academicRuleViolation(
          "Assign an instructor to this offering before adding it to the timetable",
        );
      }

      const candidate = {
        courseOfferingId: new Types.ObjectId(input.courseOfferingId),
        courseId: new Types.ObjectId(toId(offering["courseId"])),
        sectionId: new Types.ObjectId(toId(offering["sectionId"])),
        programmeId: new Types.ObjectId(toId(offering["programmeId"])),
        termId: new Types.ObjectId(toId(offering["termId"])),
        facultyUserId,
        dayOfWeek: input.dayOfWeek,
        startTime: input.startTime,
        endTime: input.endTime,
        period: input.period,
        effectiveFrom: dateOf(input.effectiveFrom),
        effectiveTo: dateOf(input.effectiveTo),
        room: input.room ?? null,
        status: "active" as const,
        createdBy: new Types.ObjectId(actorUserId),
        updatedBy: new Types.ObjectId(actorUserId),
      };

      await assertNoConflict(
        { ...candidate, excludeId: null },
        (detail) => `This slot clashes: ${detail}`,
      );

      const created = await TimetableEntryModel.create(candidate);
      // Generate immediately so the slot is visible in the monitoring view without waiting
      // for the next scheduled pass.
      await generateOccurrences(28);

      const [view] = await decorate([created.toObject() as TimetableEntryFields & { _id: unknown }]);
      return view as TimetableView;
    },

    async update(id, input, actorUserId) {
      const existing = await TimetableEntryModel.findById(id);
      if (!existing) throw notFound("Timetable entry", id);

      const next = {
        dayOfWeek: input.dayOfWeek ?? existing.dayOfWeek,
        startTime: input.startTime ?? existing.startTime,
        endTime: input.endTime ?? existing.endTime,
        period: input.period ?? existing.period,
        effectiveFrom: input.effectiveFrom ? dateOf(input.effectiveFrom) : existing.effectiveFrom,
        effectiveTo: input.effectiveTo ? dateOf(input.effectiveTo) : existing.effectiveTo,
        room: input.room === undefined ? existing.room : input.room,
        facultyUserId: oid(input.facultyUserId) ?? existing.facultyUserId,
      };

      if (next.startTime >= next.endTime) {
        throw validationError("A class must end after it starts", [
          { path: "endTime", code: "custom", message: "The end time must be later than the start time" },
        ]);
      }

      await assertNoConflict(
        {
          facultyUserId: next.facultyUserId,
          sectionId: existing.sectionId,
          termId: existing.termId,
          dayOfWeek: next.dayOfWeek,
          startTime: next.startTime,
          endTime: next.endTime,
          effectiveFrom: next.effectiveFrom,
          effectiveTo: next.effectiveTo,
          excludeId: existing._id as Types.ObjectId,
        },
        (detail) => `This change clashes: ${detail}`,
      );

      /**
       * Future occurrences are deleted before the rule is saved, then regenerated after it.
       * Only occurrences that are still `scheduled`, have no attendance session, and fall on
       * or after today are removed — everything else is history and is left alone.
       */
      const today = dateOf(new Date().toISOString().slice(0, 10));
      await ClassOccurrenceModel.deleteMany({
        timetableEntryId: existing._id,
        state: "scheduled",
        attendanceSessionId: null,
        scheduledDate: { $gte: today },
      });

      Object.assign(existing, next, { updatedBy: new Types.ObjectId(actorUserId) });
      await existing.save();
      await generateOccurrences(28);

      const [view] = await decorate([existing.toObject() as TimetableEntryFields & { _id: unknown }]);
      return view as TimetableView;
    },

    async archive(id, reason, actorUserId) {
      const existing = await TimetableEntryModel.findById(id);
      if (!existing) throw notFound("Timetable entry", id);
      const today = dateOf(new Date().toISOString().slice(0, 10));

      // Future classes from this rule disappear; past ones remain as the record of what ran.
      await ClassOccurrenceModel.deleteMany({
        timetableEntryId: existing._id,
        state: "scheduled",
        attendanceSessionId: null,
        scheduledDate: { $gte: today },
      });

      existing.status = "archived";
      existing.archivedAt = new Date();
      existing.archivedBy = new Types.ObjectId(actorUserId);
      existing.archiveReason = reason;
      existing.updatedBy = new Types.ObjectId(actorUserId);
      await existing.save();
    },

    async cancelOccurrence(id, reason, actorUserId) {
      const occurrence = await ClassOccurrenceModel.findById(id);
      if (!occurrence) throw notFound("Class occurrence", id);
      if (occurrence.state === "cancelled") {
        throw academicRuleViolation("This class has already been cancelled");
      }
      if (occurrence.attendanceSessionId) {
        throw academicRuleViolation(
          "Attendance has already been recorded for this class; it cannot be cancelled",
        );
      }

      occurrence.state = "cancelled";
      occurrence.cancelledAt = new Date();
      occurrence.cancelledBy = new Types.ObjectId(actorUserId);
      occurrence.cancellationReason = reason;
      await occurrence.save();

      return (await this.occurrencesForFaculty(toId(occurrence.facultyUserId), {
        from: dateKey(occurrence.scheduledDate),
        to: dateKey(occurrence.scheduledDate),
      })).find((row) => row.id === id) as ClassOccurrenceView;
    },

    async rescheduleOccurrence(id, input, actorUserId) {
      const original = await ClassOccurrenceModel.findById(id);
      if (!original) throw notFound("Class occurrence", id);
      if (original.state !== "scheduled") {
        throw academicRuleViolation("Only a class that is still scheduled can be moved");
      }
      if (original.attendanceSessionId) {
        throw academicRuleViolation("Attendance has already been recorded for this class");
      }

      /**
       * The replacement is a new occurrence, not an edit of the old one. The original stays,
       * marked `rescheduled`, so the academic record shows that the class was moved rather
       * than pretending it was always on the new day.
       */
      const replacement = await ClassOccurrenceModel.create({
        timetableEntryId: original.timetableEntryId,
        courseOfferingId: original.courseOfferingId,
        courseId: original.courseId,
        sectionId: original.sectionId,
        programmeId: original.programmeId,
        termId: original.termId,
        facultyUserId: original.facultyUserId,
        scheduledDate: dateOf(input.date),
        scheduledStartTime: input.startTime,
        scheduledEndTime: input.endTime,
        period: input.period,
        room: original.room,
        state: "scheduled",
        rescheduledFromId: original._id,
        attendanceSessionId: null,
        createdBy: new Types.ObjectId(actorUserId),
      });

      original.state = "rescheduled";
      original.rescheduledToId = replacement._id as Types.ObjectId;
      original.cancellationReason = input.reason;
      await original.save();

      const views = await this.occurrencesForFaculty(toId(original.facultyUserId), {
        from: dateKey(original.scheduledDate) < input.date ? dateKey(original.scheduledDate) : input.date,
        to: dateKey(original.scheduledDate) > input.date ? dateKey(original.scheduledDate) : input.date,
      });
      const byId = new Map(views.map((row) => [row.id, row]));
      return {
        original: byId.get(id) as ClassOccurrenceView,
        replacement: byId.get(toId(replacement._id)) as ClassOccurrenceView,
      };
    },

    generateOccurrences,

    async occurrencesForFaculty(facultyUserId, range) {
      return occurrencesInRange(facultyUserId, range);
    },

    async occurrencesForStudent(studentUserId, range) {
      const db = deps.mongo.connection.db;
      if (!db) throw new Error("Mongo connection is not ready");
      const enrolments = await db
        .collection("enrolments")
        .find({ studentUserId: new Types.ObjectId(studentUserId), status: "active" })
        .project({ courseOfferingId: 1 })
        .toArray();
      const offeringIds = enrolments.map((row) => row["courseOfferingId"]);
      if (offeringIds.length === 0) return [];
      return occurrencesInRange(null, { ...range, offeringIds });
    },

    async listCalendar(range) {
      const rows = await CalendarEntryModel.find({
        date: { $gte: dateOf(range.from), $lte: dateOf(range.to) },
      })
        .sort({ date: 1 })
        .lean();
      return rows.map((row) => ({
        id: toId(row["_id"]),
        date: dateKey(row.date),
        name: row.name,
        kind: row.kind,
        scope: row.scope,
        scopeRefId: toIdOrNull(row.scopeRefId),
        suspendsClasses: row.suspendsClasses,
        note: row.note ?? null,
      }));
    },

    async upsertCalendar(input, actorUserId) {
      const scopeRefId = oid(input.scopeRefId);
      if (input.scope !== "institution" && !scopeRefId) {
        throw validationError("Choose the department or programme this applies to", [
          { path: "scopeRefId", code: "custom", message: "A scoped calendar day needs a target" },
        ]);
      }
      const result = await CalendarEntryModel.findOneAndUpdate(
        { date: dateOf(input.date), scope: input.scope, scopeRefId: scopeRefId ?? null },
        {
          $set: {
            name: input.name,
            kind: input.kind,
            suspendsClasses: input.suspendsClasses,
            note: input.note ?? null,
            updatedBy: new Types.ObjectId(actorUserId),
          },
          $setOnInsert: {
            createdBy: new Types.ObjectId(actorUserId),
          },
        },
        { upsert: true, returnDocument: "after" },
      );
      if (!result) throw new Error("Calendar upsert returned no document");

      // A holiday that suspends classes must remove any that were already generated.
      if (input.suspendsClasses) {
        await ClassOccurrenceModel.deleteMany({
          scheduledDate: dateOf(input.date),
          state: "scheduled",
          attendanceSessionId: null,
        });
      }

      return {
        id: toId(result._id),
        date: dateKey(result.date),
        name: result.name,
        kind: result.kind,
        scope: result.scope,
        scopeRefId: toIdOrNull(result.scopeRefId),
        suspendsClasses: result.suspendsClasses,
        note: result.note ?? null,
      };
    },

    async deleteCalendar(id) {
      const result = await CalendarEntryModel.deleteOne({ _id: new Types.ObjectId(id) });
      if (result.deletedCount === 0) throw notFound("Calendar entry", id);
    },
  };

  /**
   * Builds occurrence views with their derived status.
   *
   * Defined as a nested function so both the faculty and student paths share one query and
   * one status derivation; the only difference is the filter.
   */
  async function occurrencesInRange(
    facultyUserId: string | null,
    range: {
      from: string;
      to: string;
      courseOfferingId?: string;
      sectionId?: string;
      offeringIds?: unknown[];
    },
  ): Promise<ClassOccurrenceView[]> {
    const db = deps.mongo.connection.db;
    if (!db) throw new Error("Mongo connection is not ready");

    const filter: Record<string, unknown> = {
      scheduledDate: { $gte: dateOf(range.from), $lte: dateOf(range.to) },
    };
    if (facultyUserId) filter["facultyUserId"] = new Types.ObjectId(facultyUserId);
    if (range.offeringIds) filter["courseOfferingId"] = { $in: range.offeringIds };
    const offeringId = oid(range.courseOfferingId);
    if (offeringId) filter["courseOfferingId"] = offeringId;
    const sectionId = oid(range.sectionId);
    if (sectionId) filter["sectionId"] = sectionId;

    const rows = await ClassOccurrenceModel.find(filter)
      .sort({ scheduledDate: 1, scheduledStartTime: 1 })
      .lean();
    if (rows.length === 0) return [];

    const settings = await deps.settings.get();
    const policy = settings.reminders;
    const offset = await offsetMinutes();
    const now = new Date();

    const courseIds = [...new Set(rows.map((row) => toId(row.courseId)))].map((v) => new Types.ObjectId(v));
    const sectionIds = [...new Set(rows.map((row) => toId(row.sectionId)))].map((v) => new Types.ObjectId(v));
    const facultyIds = [...new Set(rows.map((row) => toId(row.facultyUserId)))].map((v) => new Types.ObjectId(v));
    const sessionIds = rows
      .map((row) => (row.attendanceSessionId ? new Types.ObjectId(toId(row.attendanceSessionId)) : null))
      .filter((value): value is Types.ObjectId => value !== null);

    const [courses, sections, faculty, sessions] = await Promise.all([
      db.collection("courses").find({ _id: { $in: courseIds } }).project({ code: 1, title: 1 }).toArray(),
      db.collection("sections").find({ _id: { $in: sectionIds } }).project({ name: 1, code: 1 }).toArray(),
      db.collection("users").find({ _id: { $in: facultyIds } }).project({ name: 1 }).toArray(),
      sessionIds.length > 0
        ? db
            .collection("attendance_sessions")
            .find({ _id: { $in: sessionIds } })
            .project({ submissionState: 1 })
            .toArray()
        : Promise.resolve([]),
    ]);

    const courseById = new Map(courses.map((row) => [toId(row["_id"]), row]));
    const sectionById = new Map(sections.map((row) => [toId(row["_id"]), row]));
    const facultyById = new Map(faculty.map((row) => [toId(row["_id"]), row]));
    const sessionById = new Map(sessions.map((row) => [toId(row["_id"]), row["submissionState"] as string]));

    return rows.map((row) => {
      const course = courseById.get(toId(row.courseId));
      const section = sectionById.get(toId(row.sectionId));
      const person = facultyById.get(toId(row.facultyUserId));
      const sessionState = row.attendanceSessionId
        ? ((sessionById.get(toId(row.attendanceSessionId)) as "draft" | "submitted" | undefined) ?? "none")
        : "none";

      const monitoring = deriveMonitoringStatus({
        occurrenceState: row.state,
        date: dateKey(row.scheduledDate),
        startTime: row.scheduledStartTime,
        endTime: row.scheduledEndTime,
        sessionState,
        graceMinutes: policy.graceMinutes,
        now,
        utcOffsetMinutes: offset,
      });

      return {
        id: toId(row["_id"]),
        courseOfferingId: toId(row.courseOfferingId),
        courseCode: String(course?.["code"] ?? ""),
        courseTitle: String(course?.["title"] ?? ""),
        sectionId: toId(row.sectionId),
        sectionName: String(section?.["name"] ?? section?.["code"] ?? ""),
        facultyUserId: toId(row.facultyUserId),
        facultyName: String(person?.["name"] ?? ""),
        date: dateKey(row.scheduledDate),
        startTime: row.scheduledStartTime,
        endTime: row.scheduledEndTime,
        period: row.period,
        room: row.room ?? null,
        state: row.state,
        cancellationReason: row.cancellationReason ?? null,
        attendanceSessionId: toIdOrNull(row.attendanceSessionId),
        submissionState: sessionState,
        monitoringStatus: monitoring,
        canMark: monitoring !== "cancelled" && monitoring !== "rescheduled",
      };
    });
  }
}
