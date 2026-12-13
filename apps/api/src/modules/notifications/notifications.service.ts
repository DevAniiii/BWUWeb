import { Types } from "mongoose";

import {
  buildPaginationMeta,
  notificationIntentSchema,
  type BroadcastNotificationRequest,
  type BroadcastNotificationResponse,
  type BroadcastPreview,
  type BroadcastTarget,
  type ListNotificationsQuery,
  type NotificationDto,
  type NotificationIntent,
} from "@ams/contracts";

import { CACHE_GROUPS, notificationDomains } from "../../infra/cache/domains.js";
import { validationError } from "../../infra/errors/app-error.js";
import { toId, toIdOrNull, toIso } from "../../infra/serialisation.js";
import type { Deps } from "../module-deps.js";
import {
  NotificationModel,
  isSafeAppLink,
  type NotificationFields,
} from "./notification.model.js";

/**
 * Notification delivery and the unread badge.
 *
 * Two properties drive the design:
 *
 *  1. **Delivery is at-least-once, so duplication must be harmless.** The job
 *     runner can legitimately replay a batch after a lease expiry, and the shortage
 *     scan runs on a schedule over data that has not changed. A `dedupeKey` is
 *     therefore carried through to a unique index and a duplicate-key error is
 *     treated as "already delivered" rather than as a failure.
 *
 *  2. **A link is attacker-influenced data.** Every intent is parsed through the
 *     shared schema and the link is additionally required to be app-relative; see
 *     `isSafeAppLink`. Nothing else in the payload is rendered as markup.
 */

const NOTIFICATION_RESOURCE = "notification";

interface NotificationRow extends NotificationFields {
  _id: Types.ObjectId;
}

export interface NotificationPage {
  readonly items: NotificationDto[];
  readonly total: number;
}

export interface UnreadCount {
  readonly unread: number;
  readonly byType?: Record<string, number>;
}

export interface MarkReadResult {
  readonly updated: number;
  readonly unread: number;
}

export interface NotificationsService {
  /** Fans one intent out to every recipient. Repeats are collapsed by `dedupeKey`. */
  notify(intent: NotificationIntent): Promise<{ inserted: number }>;
  notifyMany(intents: readonly NotificationIntent[]): Promise<{ inserted: number }>;
  list(userId: string, query: ListNotificationsQuery): Promise<NotificationPage>;
  unreadCount(userId: string): Promise<UnreadCount>;
  markRead(userId: string, notificationIds?: readonly string[]): Promise<MarkReadResult>;
  markAllRead(userId: string): Promise<MarkReadResult>;
  /** Removes documents whose `expiresAt` has passed; the TTL monitor is not prompt. */
  purgeExpired(): Promise<number>;

  /**
   * Counts the accounts a broadcast target resolves to, without sending anything.
   *
   * Exposed so the compose screen can show "this will reach 47 students in Computer
   * Science, 2023 intake" *before* the registrar presses send. A broadcast that turns out
   * to reach 600 people when 40 were intended cannot be undone.
   */
  previewBroadcast(target: BroadcastTarget): Promise<BroadcastPreview>;

  /**
   * Sends a targeted notification to every account the target resolves to.
   *
   * Recipients are derived server-side from the profile and enrolment records. The client
   * never supplies them, so a broadcast cannot be aimed at an arbitrary account.
   */
  broadcast(input: BroadcastNotificationRequest): Promise<BroadcastNotificationResponse>;
}

export function createNotificationsService(deps: Deps): NotificationsService {
  function oid(value: string | null | undefined): Types.ObjectId | null {
    if (!value || !Types.ObjectId.isValid(value)) return null;
    return new Types.ObjectId(value);
  }

  /** True when the only writes that failed did so because the row already existed. */
  function isDuplicateOnlyError(error: unknown): boolean {
    if (typeof error !== "object" || error === null) return false;
    const candidate = error as { code?: unknown; writeErrors?: Array<{ code?: unknown }> };
    if (candidate.code === 11000) return true;
    if (Array.isArray(candidate.writeErrors) && candidate.writeErrors.length > 0) {
      return candidate.writeErrors.every((entry) => entry.code === 11000);
    }
    return false;
  }

  function serialise(row: NotificationRow): NotificationDto {
  
  return {
      id: toId(row._id),
      type: row.type as NotificationDto["type"],
      priority: row.priority,
      title: row.title,
      body: row.body,
      link: row.link,
      read: row.read,
      readAt: toIso(row.readAt),
      refType: row.refType,
      refId: toIdOrNull(row.refId),
      createdAt: toIso(row.createdAt) ?? new Date(0).toISOString(),
    };
  }

  async function unreadDomainInvalidate(userId: string): Promise<void> {
    // Invalidation only after the write has committed.
    await deps.cache.invalidate({
      domains: [{ group: CACHE_GROUPS.notifications, domain: notificationDomains.unreadForUser(userId) }],
    });
  }

  /**
   * Validates and expands intents into documents.
   *
   * The retention window is read once per call rather than per recipient, so a
   * fan-out to 5 000 students is still a single settings read.
   */
  async function buildDocuments(intents: readonly NotificationIntent[]): Promise<{
    documents: Array<Record<string, unknown>>;
    userIds: string[];
  }> {
    const settings = await deps.settings.get();
    const retentionDays = settings.retention.notificationRetentionDays;
    const expiresAt = new Date(Date.now() + retentionDays * 24 * 60 * 60 * 1000);

    const documents: Array<Record<string, unknown>> = [];
    const userIds: string[] = [];

    for (const raw of intents) {
      const intent = notificationIntentSchema.parse(raw);
      if (intent.link !== null && !isSafeAppLink(intent.link)) {
        // An absolute or scheme-bearing URL is a stored-XSS and open-redirect
        // vector, so it is refused rather than rewritten.
        throw validationError("A notification link must be an app-relative path", [
          {
            path: "link",
            code: "custom",
            message: "Use a path such as /dashboard/results, not an absolute URL",
          },
        ]);
      }
      for (const userId of intent.userIds) {
        const objectId = oid(userId);
        if (!objectId) continue;
        userIds.push(userId);
        documents.push({
          userId: objectId,
          type: intent.type,
          priority: intent.priority,
          title: intent.title,
          body: intent.body,
          link: intent.link,
          read: false,
          readAt: null,
          refType: intent.refType,
          refId: oid(intent.refId ?? null),
          dedupeKey: intent.dedupeKey,
          expiresAt,
        });
      }
    }

    return { documents, userIds };
  }

  async function deliver(intents: readonly NotificationIntent[]): Promise<{ inserted: number }> {
    if (intents.length === 0) return { inserted: 0 };
    const { documents, userIds } = await buildDocuments(intents);
    if (documents.length === 0) return { inserted: 0 };

    /**
     * `ordered: false` so one duplicate does not stop the rest of the fan-out, and
     * the duplicate-key error is swallowed: the unique `{ userId, dedupeKey }`
     * partial index is the dedupe mechanism, so "already there" is success.
     */
    let inserted = documents.length;
    try {
      await NotificationModel.insertMany(documents, { ordered: false });
    } catch (error) {
      if (!isDuplicateOnlyError(error)) throw error;
      const writeErrors = (error as { writeErrors?: unknown[] }).writeErrors ?? [];
      inserted = Math.max(0, documents.length - writeErrors.length);
      deps.logger.debug(
        { attempted: documents.length, duplicates: writeErrors.length },
        "notification fan-out collapsed duplicate deliveries",
      );
    }

    // A new unread notification changes the badge for each recipient.
    for (const userId of new Set(userIds)) await unreadDomainInvalidate(userId);
    return { inserted };
  }

  /**
   * Kept as a local function (rather than only an object method) so `markRead` can
   * call it without relying on `this`, which breaks the moment a caller destructures
   * the service.
   */
  async function unreadCount(userId: string): Promise<UnreadCount> {
    const userObjectId = oid(userId);
    if (!userObjectId) return { unread: 0, byType: {} };
    const result = await deps.cache.getOrLoad(
      {
        group: CACHE_GROUPS.notifications,
        domain: notificationDomains.unreadForUser(userId),
      },
      {
        ttlSeconds: deps.env.CACHE_NOTIFICATION_COUNT_TTL_SECONDS,
        load: async () => {
          // Index: `{ userId: 1, read: 1, createdAt: -1 }` serves the equality on
          // both fields; the group-by is over the already-narrowed set.
          const rows = await NotificationModel.aggregate<{ _id: string; count: number }>([
            { $match: { userId: userObjectId, read: false } },
            { $group: { _id: "$type", count: { $sum: 1 } } },
          ]);
          const byType: Record<string, number> = {};
          let unread = 0;
          for (const row of rows) {
            byType[row._id] = row.count;
            unread += row.count;
          }
          return { unread, byType };
        },
      },
    );
    return result.value;
  }

  async function markAllRead(userId: string): Promise<MarkReadResult> {
    const userObjectId = oid(userId);
    if (!userObjectId) return { updated: 0, unread: 0 };
    const now = new Date();
    // Index: `{ userId: 1, read: 1, createdAt: -1 }` — equality on `userId` and
    // `read`, so this touches only the unread set.
    const result = await NotificationModel.updateMany(
      { userId: userObjectId, read: false },
      { $set: { read: true, readAt: now } },
    );
    if (result.modifiedCount > 0) await unreadDomainInvalidate(userId);
    return { updated: result.modifiedCount, unread: 0 };
  }

  /**
   * Resolves a broadcast target to the accounts it covers.
   *
   * ## How the dimensions combine
   *
   * Each supplied dimension narrows the set; they are ANDed, not ORed. That is what makes
   * "the 2023 intake in Computer Science" expressible: department + batch, two dimensions,
   * one cohort. An OR would make the same request return the whole department *plus* the
   * whole intake, which is not what a registrar means.
   *
   * Students are found through `student_profiles`, which denormalises department, programme,
   * batch and section precisely so that this query is index-only rather than a four-level
   * join. Faculty are found through `faculty_profiles`, which carries the department.
   *
   * A student with no active status is excluded: notifying a graduated or withdrawn account
   * is noise at best and a privacy question at worst.
   */
  async function resolveBroadcast(target: BroadcastTarget): Promise<{
    studentUserIds: Types.ObjectId[];
    facultyUserIds: Types.ObjectId[];
  }> {
    const { StudentProfileModel } = await import("../users/student-profile.model.js");
    const { FacultyProfileModel } = await import("../users/faculty-profile.model.js");

    const wantsStudents = target.audience === "students" || target.audience === "everyone";
    const wantsFaculty = target.audience === "faculty" || target.audience === "everyone";

    const studentUserIds: Types.ObjectId[] = [];
    if (wantsStudents) {
      const filter: Record<string, unknown> = { status: "active" };
      const departmentId = oid(target.departmentId);
      if (departmentId) filter["departmentId"] = departmentId;
      const programmeId = oid(target.programmeId);
      if (programmeId) filter["programmeId"] = programmeId;
      const batchId = oid(target.batchId);
      if (batchId) filter["batchId"] = batchId;
      const sectionId = oid(target.sectionId);
      if (sectionId) filter["sectionId"] = sectionId;

      // `termId` narrows to students who are actually enrolled this term, which is the
      // difference between "this cohort" and "this cohort who are studying right now".
      const termId = oid(target.termId);
      if (termId) {
        const { EnrolmentModel } = await import("../enrolments/enrolment.model.js");
        const enrolled = await EnrolmentModel.distinct("studentUserId", {
          termId,
          status: "active",
        });
        filter["userId"] = { $in: enrolled };
      }

      const profiles = await StudentProfileModel.find(filter, { userId: 1 }).lean();
      for (const profile of profiles) {
        const id = oid(toId(profile.userId));
        if (id) studentUserIds.push(id);
      }
    }

    const facultyUserIds: Types.ObjectId[] = [];
    if (wantsFaculty) {
      const filter: Record<string, unknown> = { status: "active" };
      const departmentId = oid(target.departmentId);
      if (departmentId) filter["departmentId"] = departmentId;
      // A programme, batch or section does not describe a faculty member's placement, so
      // those dimensions are ignored rather than silently returning nobody.
      const profiles = await FacultyProfileModel.find(filter, { userId: 1 }).lean();
      for (const profile of profiles) {
        const id = oid(toId(profile.userId));
        if (id) facultyUserIds.push(id);
      }
    }

    return { studentUserIds, facultyUserIds };
  }

  async function previewBroadcast(target: BroadcastTarget): Promise<BroadcastPreview> {
    const { studentUserIds, facultyUserIds } = await resolveBroadcast(target);
    return {
      students: studentUserIds.length,
      faculty: facultyUserIds.length,
      total: studentUserIds.length + facultyUserIds.length,
    };
  }

  /**
   * Sends the broadcast.
   *
   * The fan-out is chunked because a department-wide notice can legitimately reach several
   * thousand accounts and a single `insertMany` of that size is a needlessly large write.
   * A `dedupeKey` is derived from the notification content so that sending the same notice
   * twice — a double click, a retried request — does not deliver it twice.
   */
  async function broadcast(
    input: BroadcastNotificationRequest,
  ): Promise<BroadcastNotificationResponse> {
    const { studentUserIds, facultyUserIds } = await resolveBroadcast(input.target);
    const recipients = [...studentUserIds, ...facultyUserIds];
    if (recipients.length === 0) {
      return { recipients: 0, delivered: 0, queued: false };
    }

    /**
     * A stable dedupe key per (content, recipient). Two identical sends within the
     * notification retention window therefore collapse instead of duplicating, which is
     * the behaviour an administrator pressing send twice actually wants.
     */
    const contentKey = `${input.title}|${input.body}`.slice(0, 120);

    let delivered = 0;
    const CHUNK = 200;
    for (let offset = 0; offset < recipients.length; offset += CHUNK) {
      const chunk = recipients.slice(offset, offset + CHUNK);
      const result = await deliver(
        chunk.map((userId) => ({
          userIds: [userId.toHexString()],
          type: "administrative" as const,
          priority: input.priority,
          title: input.title,
          body: input.body,
          link: input.link,
          refType: "broadcast",
          refId: null,
          dedupeKey: `broadcast:${contentKey}:${userId.toHexString()}`,
        })),
      );
      delivered += result.inserted;
    }

    deps.logger.info(
      {
        recipients: recipients.length,
        delivered,
        audience: input.target.audience,
        departmentId: input.target.departmentId,
        batchId: input.target.batchId,
      },
      "administrative broadcast sent",
    );

    // The unread count for every recipient is now stale.
    deps.cache.invalidate({ groups: [CACHE_GROUPS.notifications] });

    return { recipients: recipients.length, delivered, queued: false };
  }

  return {
    async notify(intent) {
      return deliver([intent]);
    },

    async notifyMany(intents) {
      return deliver(intents);
    },

    async list(userId, query) {
      const userObjectId = oid(userId);
      if (!userObjectId) return { items: [], total: 0 };
      const page = Math.max(1, query.page);
      const pageSize = Math.min(200, Math.max(1, query.pageSize));

      const filter: Record<string, unknown> = { userId: userObjectId };
      if (query.unreadOnly) filter["read"] = false;
      if (query.type) filter["type"] = query.type;

      // Index: `{ userId: 1, read: 1, createdAt: -1 }` when unread-only, otherwise
      // `{ userId: 1, createdAt: -1 }`. Sorting by priority is not offered because
      // it would require a full sort of the user's history for no product value;
      // the contract only exposes priority ordering as an enum member.
      const sort: Record<string, 1 | -1> = { createdAt: query.sortDir === "asc" ? 1 : -1 };

      const [rows, total] = await Promise.all([
        NotificationModel.find(filter)
          .sort(sort)
          .skip((page - 1) * pageSize)
          .limit(pageSize)
          .lean<NotificationRow[]>(),
        NotificationModel.countDocuments(filter),
      ]);
      return { items: rows.map(serialise), total };
    },

    async unreadCount(userId) {
      return unreadCount(userId);
    },

    async markRead(userId, notificationIds) {
      const userObjectId = oid(userId);
      if (!userObjectId) return { updated: 0, unread: 0 };
      const filter: Record<string, unknown> = { userId: userObjectId, read: false };
      if (notificationIds && notificationIds.length > 0) {
        const ids = notificationIds
          .map((value) => oid(value))
          .filter((value): value is Types.ObjectId => value !== null);
        if (ids.length === 0) {
          const current = await unreadCount(userId);
          return { updated: 0, unread: current.unread };
        }
        filter["_id"] = { $in: ids };
      } else {
        // No ids means "everything"; the route maps an omitted body to markAllRead,
        // so this branch is only reached deliberately.
        return markAllRead(userId);
      }

      const now = new Date();
      const result = await NotificationModel.updateMany(filter, {
        $set: { read: true, readAt: now },
      });
      if (result.modifiedCount > 0) await unreadDomainInvalidate(userId);
      const current = await unreadCount(userId);
      return { updated: result.modifiedCount, unread: current.unread };
    },

    async markAllRead(userId) {
      return markAllRead(userId);
    },

    previewBroadcast,
    broadcast,

    async purgeExpired() {
      // Index: `{ expiresAt: 1 }`. The TTL monitor runs about once a minute, so this
      // exists to make the unread count honest for a document that is about to go.
      const result = await NotificationModel.deleteMany({ expiresAt: { $lte: new Date() } });
      return result.deletedCount ?? 0;
    },
  };
}

/** Re-exported so callers building a paginated envelope cannot diverge. */
export { buildPaginationMeta, NOTIFICATION_RESOURCE };
