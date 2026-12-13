import { Types } from "mongoose";

import { ClassOccurrenceModel } from "./class-occurrence.model.js";
import { CalendarEntryModel, TimetableEntryModel } from "./timetable.model.js";
import { toId } from "../../infra/serialisation.js";
import type { Logger } from "../../infra/logger.js";

/**
 * Materialises class occurrences from the weekly timetable.
 *
 * ## Why this is a free function rather than a service method
 *
 * The seeder needs it, the API needs it, and a test needs it. All three have different
 * dependency sets, so a function that takes only a window and a logger is usable by all of
 * them, while a service method would force each caller to construct the whole container. It
 * also makes the generator testable in isolation, which matters because it is the piece that
 * decides whether a class "existed".
 *
 * ## Three rules it implements
 *
 * 1. **A rule only produces classes inside its own effective window**, intersected with the
 *    requested horizon. An expired rule stops producing classes without being deleted.
 * 2. **A holiday produces nothing at all.** Occurrences are skipped rather than generated
 *    and then cancelled, so a class never appears to have been scheduled on a day the
 *    institution was closed.
 * 3. **Re-running is safe.** The unique `{ offering, date, period }` index means a second
 *    run inserts nothing, so this can run on every boot, after every timetable edit, and on
 *    every monitoring tick without producing duplicates.
 */
export interface GenerationWindow {
  /** First date to consider, as a UTC-midnight date. */
  readonly from: Date;
  /** Last date to consider, inclusive. */
  readonly to: Date;
  readonly utcOffsetMinutes: number;
  readonly logger?: Logger;
}

export async function generateOccurrencesForWindow(
  window: GenerationWindow,
): Promise<{ created: number; scanned: number }> {
  const { from, to, utcOffsetMinutes, logger } = window;
  if (from > to) return { created: 0, scanned: 0 };

  const rules = await TimetableEntryModel.find(
    {
      status: "active",
      effectiveFrom: { $lte: to },
      effectiveTo: { $gte: from },
    },
    {
      courseOfferingId: 1,
      courseId: 1,
      sectionId: 1,
      programmeId: 1,
      termId: 1,
      facultyUserId: 1,
      dayOfWeek: 1,
      startTime: 1,
      endTime: 1,
      period: 1,
      room: 1,
      effectiveFrom: 1,
      effectiveTo: 1,
    },
  ).lean();

  if (rules.length === 0) return { created: 0, scanned: 0 };

  /**
   * Holidays are read once for the whole window rather than per candidate date. An
   * institution-wide holiday and a scoped one are kept apart because they are matched
   * against different fields on the rule.
   */
  const holidays = await CalendarEntryModel.find(
    { suspendsClasses: true, date: { $gte: from, $lte: to } },
    { date: 1, scope: 1, scopeRefId: 1 },
  ).lean();

  const institutionHolidays = new Set<string>();
  const programmeHolidays = new Set<string>();
  const departmentHolidays = new Set<string>();
  for (const holiday of holidays) {
    const key = holiday.date.toISOString().slice(0, 10);
    if (holiday.scope === "institution") institutionHolidays.add(key);
    else if (holiday.scope === "programme") programmeHolidays.add(`${key}:${toId(holiday.scopeRefId)}`);
    else departmentHolidays.add(`${key}:${toId(holiday.scopeRefId)}`);
  }

  const documents: Array<Record<string, unknown>> = [];
  let scanned = 0;
  const now = new Date();

  for (const rule of rules) {
    let cursor = rule.effectiveFrom > from ? startOfDayUtc(rule.effectiveFrom) : from;
    const last = rule.effectiveTo < to ? startOfDayUtc(rule.effectiveTo) : to;

    while (cursor <= last) {
      scanned += 1;
      const key = cursor.toISOString().slice(0, 10);
      const weekday = new Date(cursor.getTime() + utcOffsetMinutes * 60_000).getUTCDay();

      const suspended =
        institutionHolidays.has(key) ||
        programmeHolidays.has(`${key}:${toId(rule.programmeId)}`) ||
        departmentHolidays.has(`${key}:${toId(rule.sectionId)}`);

      if (weekday === rule.dayOfWeek && !suspended) {
        documents.push({
          timetableEntryId: new Types.ObjectId(toId(rule["_id"])),
          courseOfferingId: rule.courseOfferingId,
          courseId: rule.courseId,
          sectionId: rule.sectionId,
          programmeId: rule.programmeId,
          termId: rule.termId,
          facultyUserId: rule.facultyUserId,
          scheduledDate: cursor,
          scheduledStartTime: rule.startTime,
          scheduledEndTime: rule.endTime,
          period: rule.period,
          room: rule.room ?? null,
          state: "scheduled",
          attendanceSessionId: null,
          createdAt: now,
          updatedAt: now,
        });
      }
      cursor = new Date(cursor.getTime() + 86_400_000);
    }
  }

  if (documents.length === 0) return { created: 0, scanned };

  /**
   * `ordered: false` so one collision does not abort the batch. A duplicate key here is the
   * expected outcome of a re-run, not a failure, so it is counted and reported at debug.
   */
  try {
    const result = await ClassOccurrenceModel.insertMany(documents, { ordered: false });
    return { created: result.length, scanned };
  } catch (error) {
    const writeErrors = (error as { writeErrors?: unknown[] }).writeErrors ?? [];
    const inserted = (error as { insertedDocs?: unknown[] }).insertedDocs ?? [];
    if ((error as { code?: number }).code !== 11000 && writeErrors.length === 0) throw error;
    logger?.debug(
      { attempted: documents.length, duplicates: writeErrors.length, created: inserted.length },
      "occurrence generation skipped rows that already existed",
    );
    return { created: inserted.length, scanned };
  }
}

/** Normalises any date to UTC midnight, which is how occurrences store their day. */
function startOfDayUtc(value: Date): Date {
  return new Date(`${value.toISOString().slice(0, 10)}T00:00:00.000Z`);
}