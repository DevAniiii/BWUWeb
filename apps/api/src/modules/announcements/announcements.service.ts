import { Types } from "mongoose";

import {
  buildPaginationMeta,
  type AnnouncementDto,
  type CreateAnnouncementRequest,
  type ListAnnouncementsQuery,
  type UpdateAnnouncementRequest,
} from "@ams/contracts";

import { CACHE_GROUPS } from "../../infra/cache/domains.js";
import { COLLECTIONS } from "../../infra/db/schema-conventions.js";
import {
  academicRuleViolation,
  invalidStateTransition,
  notFound,
  validationError,
} from "../../infra/errors/app-error.js";
import { toId, toIso, toUserRef } from "../../infra/serialisation.js";
import type { AuthenticatedPrincipal } from "../../types/express.js";
import type { Deps } from "../module-deps.js";
import {
  AnnouncementModel,
  AnnouncementReadModel,
  buildAudienceKey,
  buildViewerTokens,
  type AnnouncementFields,
} from "./announcement.model.js";

/**
 * Announcements.
 *
 * The read path is deliberately two queries rather than N+1:
 *
 *   1. one indexed `$or` over the viewer's audience tokens returns the page of
 *      announcements (see `announcement.model.ts` for the token design);
 *   2. one batched `announcement_reads` lookup resolves `read` for the whole page.
 *
 * The viewer's tokens are derived by a fixed number of queries — profile,
 * enrolments, assignments, the offerings those assignments point at — regardless
 * of how many announcements come back.
 */

/** Cache domain for the per-viewer recent list; the group version covers the rest. */
function recentDomain(userId: string): string {
  return `recent:${userId}`;
}

const ANNOUNCEMENT_RESOURCE = "announcement";

interface AnnouncementRow extends AnnouncementFields {
  _id: Types.ObjectId;
}

export interface AnnouncementPage {
  readonly items: AnnouncementDto[];
  readonly total: number;
}

export interface AnnouncementsService {
  create(input: CreateAnnouncementRequest, principal: AuthenticatedPrincipal): Promise<AnnouncementDto>;
  update(
    id: string,
    input: UpdateAnnouncementRequest,
    principal: AuthenticatedPrincipal,
  ): Promise<AnnouncementDto>;
  publish(id: string, principal: AuthenticatedPrincipal): Promise<AnnouncementDto>;
  archive(id: string, principal: AuthenticatedPrincipal, reason?: string): Promise<AnnouncementDto>;
  listForViewer(principal: AuthenticatedPrincipal, query: ListAnnouncementsQuery): Promise<AnnouncementPage>;
  listForAdmin(query: ListAnnouncementsQuery): Promise<AnnouncementPage>;
  markRead(userId: string, announcementIds: readonly string[]): Promise<{ updated: number }>;
  /** Dashboard hook: the pinned-first slice of the viewer feed, cached per user. */
  recentForViewer(principal: AuthenticatedPrincipal, limit: number): Promise<AnnouncementDto[]>;
}

export function createAnnouncementsService(deps: Deps): AnnouncementsService {
  const { logger } = deps;

  // ————————————————————————————— helpers —————————————————————————————
  function oid(value: string | null | undefined): Types.ObjectId | null {
    if (!value || !Types.ObjectId.isValid(value)) return null;
    return new Types.ObjectId(value);
  }

  function isDuplicateKeyError(error: unknown): boolean {
    return (
      typeof error === "object" &&
      error !== null &&
      (error as { code?: unknown }).code === 11000
    );
  }

  /** Escapes user input before it reaches a `$regex`, so `.` cannot become a wildcard. */
  function escapeRegex(value: string): string {
    return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  }

  /**
   * The scope tokens a viewer belongs to, derived once.
   *
   * Fixed query count: student profile (or faculty profile), active enrolments,
   * active faculty assignments, and the offerings those assignments reference.
   * Nothing here scales with the number of announcements returned.
   */
  async function viewerTokenSets(principal: AuthenticatedPrincipal): Promise<{
    audienceTokens: string[];
    scopeTokens: string[];
  }> {
    const userId = oid(principal.userId);
    const audienceTokens = new Set<string>(["institution"]);
    const scopeTokens = new Set<string>();
    if (!userId) return { audienceTokens: [...audienceTokens], scopeTokens: [] };

    for (const role of principal.roles) {
      if (role === "student") audienceTokens.add("student");
      else if (role === "faculty") audienceTokens.add("faculty");
      else if (role === "admin") audienceTokens.add("administrator");
    }
    if (principal.primaryRole === "admin") audienceTokens.add("administrator");

    // Index: `student_profiles.userId` unique.
    const student = await deps.mongo.connection
      .collection(COLLECTIONS.studentProfiles)
      .findOne<{
        departmentId?: unknown;
        programmeId?: unknown;
        batchId?: unknown;
        sectionId?: unknown;
      }>({ userId });
    if (student) {
      if (student.departmentId) scopeTokens.add(`department:${toId(student.departmentId)}`);
      if (student.programmeId) scopeTokens.add(`programme:${toId(student.programmeId)}`);
      if (student.batchId) scopeTokens.add(`batch:${toId(student.batchId)}`);
      if (student.sectionId) scopeTokens.add(`section:${toId(student.sectionId)}`);
    }

    // Index: `faculty_profiles.userId` unique.
    const faculty = await deps.mongo.connection
      .collection(COLLECTIONS.facultyProfiles)
      .findOne<{ departmentId?: unknown }>({ userId });
    if (faculty?.departmentId) scopeTokens.add(`department:${toId(faculty.departmentId)}`);

    // Index: `enrolments { courseOfferingId: 1, studentUserId: 1 }` is unique; the
    // `{ studentUserId: 1, status: 1, termId: 1 }` index serves this predicate.
    const enrolments = await deps.mongo.connection
      .collection(COLLECTIONS.enrolments)
      .find({ studentUserId: userId, status: "active" }, { projection: { courseOfferingId: 1 } })
      .toArray();

    // Index: `faculty_assignments { facultyUserId: 1, isActive: 1 }`.
    const assignments = await deps.mongo.connection
      .collection(COLLECTIONS.facultyAssignments)
      .find({ facultyUserId: userId, isActive: true }, { projection: { courseOfferingId: 1 } })
      .toArray();

    const offeringIds = [
      ...new Set(
        [...enrolments, ...assignments]
          .map((row) => oid(toId(row["courseOfferingId"])))
          .filter((value): value is Types.ObjectId => value !== null),
      ),
    ];

    if (offeringIds.length > 0) {
      // Index: `course_offerings._id` primary key; `courseOfferings` is the only
      // collection whose *section* a viewer inherits from an offering.
      const offerings = await deps.mongo.connection
        .collection(COLLECTIONS.courseOfferings)
        .find({ _id: { $in: offeringIds } }, { projection: { sectionId: 1 } })
        .toArray();
      for (const offering of offerings) {
        scopeTokens.add(`course_offering:${toId(offering["_id"])}`);
        if (offering["sectionId"]) scopeTokens.add(`section:${toId(offering["sectionId"])}`);
      }
    }

    return { audienceTokens: [...audienceTokens], scopeTokens: [...scopeTokens] };
  }

  /** The indexed `$or` described in `announcement.model.ts`. */
  function audienceFilter(tokens: readonly string[]): Record<string, unknown>[] {
    const byAudience = new Map<string, string[]>();
    for (const token of tokens) {
      const audience = token.startsWith("institution")
        ? "institution"
        : token.startsWith("student")
          ? "students"
          : token.startsWith("faculty")
            ? "faculty"
            : token.startsWith("administrator")
              ? "administrators"
              : null;
      if (!audience) continue;
      const list = byAudience.get(audience) ?? [];
      list.push(token);
      byAudience.set(audience, list);
    }
    return [...byAudience.entries()].map(([audience, keys]) => ({
      audience,
      audienceKey: { $in: keys },
    }));
  }

  /**
   * Resolves the display reference for each document's scope, batched per scope
   * type. An announcement whose scope record was deleted simply serialises with
   * `scope: null` rather than failing the whole page.
   */
  async function loadScopeRefs(rows: readonly AnnouncementRow[]) {
    const result = new Map<string, { id: string; code: string; name: string }>();
    const byType = new Map<string, Types.ObjectId[]>();
    for (const row of rows) {
      if (row.scopeType === "none" || !row.scopeId) continue;
      const list = byType.get(row.scopeType) ?? [];
      list.push(row.scopeId);
      byType.set(row.scopeType, list);
    }

    const collectionFor: Record<string, string> = {
      department: COLLECTIONS.departments,
      programme: COLLECTIONS.programmes,
      batch: COLLECTIONS.batches,
      section: COLLECTIONS.sections,
    };

    for (const [scopeType, ids] of byType) {
      if (scopeType === "course_offering") {
        // Index: `course_offerings._id`; the course join is the `courses.code`
        // unique index. One query for the whole page.
        const offerings = await deps.mongo.connection
          .collection(COLLECTIONS.courseOfferings)
          .find({ _id: { $in: ids } }, { projection: { courseId: 1 } })
          .toArray();
        const courseIds = offerings
          .map((offering) => oid(toId(offering["courseId"])))
          .filter((value): value is Types.ObjectId => value !== null);
        const courses = courseIds.length
          ? await deps.mongo.connection
              .collection(COLLECTIONS.courses)
              .find({ _id: { $in: courseIds } }, { projection: { code: 1, title: 1 } })
              .toArray()
          : [];
        const courseById = new Map(courses.map((course) => [toId(course["_id"]), course]));
        for (const offering of offerings) {
          const course = courseById.get(toId(offering["courseId"]));
          result.set(`course_offering:${toId(offering["_id"])}`, {
            id: toId(offering["_id"]),
            code: typeof course?.["code"] === "string" ? course["code"] : "",
            name: typeof course?.["title"] === "string" ? course["title"] : "",
          });
        }
        continue;
      }

      const collection = collectionFor[scopeType];
      if (!collection) continue;
      const docs = await deps.mongo.connection
        .collection(collection)
        .find({ _id: { $in: ids } }, { projection: { code: 1, name: 1 } })
        .toArray();
      for (const doc of docs) {
        result.set(`${scopeType}:${toId(doc["_id"])}`, {
          id: toId(doc["_id"]),
          code: typeof doc["code"] === "string" ? doc["code"] : "",
          name: typeof doc["name"] === "string" ? doc["name"] : "",
        });
      }
    }
    return result;
  }

  /** One batched user lookup for every distinct actor on the page. */
  async function loadActors(rows: readonly AnnouncementRow[]) {
    const ids = new Set<string>();
    for (const row of rows) {
      if (row.createdBy) ids.add(toId(row.createdBy));
      if (row.publishedByUserId) ids.add(toId(row.publishedByUserId));
    }
    if (ids.size === 0) return new Map<string, ReturnType<typeof toUserRef>>();
    // Index: `users._id` primary key.
    const actorIds = [...ids]
      .map((value) => oid(value))
      .filter((value): value is Types.ObjectId => value !== null);
    const users = await deps.mongo.connection
      .collection(COLLECTIONS.users)
      .find({ _id: { $in: actorIds } }, { projection: { name: 1, email: 1 } })
      .toArray();
    return new Map(users.map((user) => [toId(user["_id"]), toUserRef(user)]));
  }

  /** One batched read lookup; `read` is a single indexed query for the whole page. */
  async function loadReadMarkers(
    userId: string | null,
    rows: readonly AnnouncementRow[],
  ): Promise<Set<string>> {
    if (!userId || rows.length === 0) return new Set();
    const userObjectId = oid(userId);
    if (!userObjectId) return new Set();
    // Index: `announcement_reads` unique `{ announcementId: 1, userId: 1 }` prefix.
    const markers = await AnnouncementReadModel.find({
      userId: userObjectId,
      announcementId: { $in: rows.map((row) => row._id) },
    })
      .select("announcementId")
      .lean();
    return new Set(markers.map((marker) => toId(marker.announcementId)));
  }

  function serialise(
    row: AnnouncementRow,
    context: {
      readonly scopeRefs: Map<string, { id: string; code: string; name: string }>;
      readonly actors: Map<string, ReturnType<typeof toUserRef>>;
      readonly readIds: Set<string>;
      readonly now: number;
    },
  ): AnnouncementDto {
    const scope =
      row.scopeType === "none" || !row.scopeId
        ? null
        : (context.scopeRefs.get(`${row.scopeType}:${toId(row.scopeId)}`) ?? null);
    return {
      id: toId(row._id),
      title: row.title,
      body: row.body,
      audience: row.audience,
      scopeType: row.scopeType,
      scope,
      priority: row.priority,
      state: row.state,
      pinned: row.pinned,
      publishedAt: toIso(row.publishedAt),
      expiresAt: toIso(row.expiresAt),
      isExpired: row.expiresAt !== null && row.expiresAt.getTime() <= context.now,
      createdBy: row.createdBy ? (context.actors.get(toId(row.createdBy)) ?? null) : null,
      publishedBy: row.publishedByUserId
        ? (context.actors.get(toId(row.publishedByUserId)) ?? null)
        : null,
      read:
        context.readIds.size === 0 && row.state !== "published"
          ? null
          : context.readIds.has(toId(row._id)),
      attachmentUrl: row.attachmentUrl,
      createdAt: toIso(row.createdAt) ?? new Date(0).toISOString(),
      updatedAt: toIso(row.updatedAt) ?? new Date(0).toISOString(),
    };
  }

  async function serialiseMany(
    rows: readonly AnnouncementRow[],
    viewerUserId: string | null,
  ): Promise<AnnouncementDto[]> {
    const [scopeRefs, actors, readIds] = await Promise.all([
      loadScopeRefs(rows),
      loadActors(rows),
      loadReadMarkers(viewerUserId, rows),
    ]);
    const now = Date.now();
    return rows.map((row) => serialise(row, { scopeRefs, actors, readIds, now }));
  }

  /**
   * Shared listing pipeline.
   *
   * The `$match` is served by `{ audience: 1, audienceKey: 1, publishedAt: -1 }`
   * for the viewer feed and by `{ state: 1, publishedAt: -1 }` for the
   * administrator list. Sorting is applied before `$facet` so the same sort order
   * decides both the page and the total.
   */
  async function runList(
    filter: Record<string, unknown>,
    query: ListAnnouncementsQuery,
    viewerUserId: string | null,
  ): Promise<AnnouncementPage> {
    const page = Math.max(1, query.page);
    const pageSize = Math.min(200, Math.max(1, query.pageSize));

    const priorityRank = {
      $switch: {
        branches: [
          { case: { $eq: ["$priority", "urgent"] }, then: 3 },
          { case: { $eq: ["$priority", "important"] }, then: 2 },
        ],
        default: 1,
      },
    };
    const sortKey: Record<string, 1 | -1> = {};
    if (query.pinnedFirst) sortKey["pinned"] = -1;
    if (query.sortBy === "priority") sortKey["__priorityRank"] = -1;
    if (query.sortBy === "createdAt") sortKey["createdAt"] = query.sortDir === "asc" ? 1 : -1;
    if (query.sortBy === "publishedAt") sortKey["publishedAt"] = query.sortDir === "asc" ? 1 : -1;
    // A stable tiebreaker, always last, so pagination cannot repeat a row.
    sortKey["_id"] = -1;

    const [facets] = await AnnouncementModel.aggregate<{
      rows: AnnouncementRow[];
      total: Array<{ value: number }>;
    }>([
      { $match: filter },
      { $addFields: { __priorityRank: priorityRank } },
      { $sort: sortKey },
      {
        $facet: {
          rows: [{ $skip: (page - 1) * pageSize }, { $limit: pageSize }],
          total: [{ $count: "value" }],
        },
      },
    ]);

    const rows = (facets?.rows ?? []);
    const total = facets?.total?.[0]?.value ?? 0;
    return { items: await serialiseMany(rows, viewerUserId), total };
  }

  function baseFilter(query: ListAnnouncementsQuery): Record<string, unknown> {
    const filter: Record<string, unknown> = {};
    if (query.audience) filter["audience"] = query.audience;
    if (query.scopeType) filter["scopeType"] = query.scopeType;
    const scope = oid(query.scopeId);
    if (scope) filter["scopeId"] = scope;
    if (query.search) {
      const pattern = new RegExp(escapeRegex(query.search), "i");
      filter["$and"] = [{ $or: [{ title: pattern }, { body: pattern }] }];
    }
    return filter;
  }

  function notExpiredClause(): Record<string, unknown> {
    return { $or: [{ expiresAt: null }, { expiresAt: { $gt: new Date() } }] };
  }

  async function getRow(id: string): Promise<AnnouncementRow> {
    const objectId = oid(id);
    if (!objectId) throw notFound("Announcement", id);
    const row = await AnnouncementModel.findById(objectId).lean<AnnouncementRow | null>();
    if (!row) throw notFound("Announcement", id);
    return row;
  }

  async function loadOne(row: AnnouncementRow, viewerUserId: string | null): Promise<AnnouncementDto> {
    const [dto] = await serialiseMany([row], viewerUserId);
    if (!dto) throw notFound("Announcement", toId(row._id));
    return dto;
  }

  // ————————————————————————————— writes —————————————————————————————

  async function create(
    input: CreateAnnouncementRequest,
    principal: AuthenticatedPrincipal,
  ): Promise<AnnouncementDto> {
    const scopeId = oid(input.scopeId ?? null);
    const now = new Date();
    const publish = input.publish;
    const audienceKey = buildAudienceKey({
      audience: input.audience,
      scopeType: input.scopeType,
      scopeId: scopeId ? scopeId.toHexString() : null,
    });

    const created = await AnnouncementModel.create({
      title: input.title,
      body: input.body,
      audience: input.audience,
      scopeType: input.scopeType,
      scopeId,
      priority: input.priority,
      state: publish ? "published" : "draft",
      pinned: input.pinned,
      publishedAt: publish ? now : null,
      publishedByUserId: publish ? oid(principal.userId) : null,
      expiresAt: input.expiresAt ? new Date(input.expiresAt) : null,
      attachmentUrl: input.attachmentUrl ?? null,
      audienceKey,
      createdBy: oid(principal.userId),
      updatedBy: oid(principal.userId),
    });

    await deps.audit.recordStandalone({
      action: "announcement.created",
      resourceType: ANNOUNCEMENT_RESOURCE,
      resourceId: toId(created._id),
      resourceLabel: created.title,
      actor: { userId: principal.userId, role: principal.primaryRole },
      changes: [
        { field: "state", before: null, after: created.state },
        { field: "audience", before: null, after: created.audience },
        { field: "scopeType", before: null, after: created.scopeType },
      ],
    });
    if (publish) {
      await deps.audit.recordStandalone({
        action: "announcement.published",
        resourceType: ANNOUNCEMENT_RESOURCE,
        resourceId: toId(created._id),
        resourceLabel: created.title,
        actor: { userId: principal.userId, role: principal.primaryRole },
      });
    }

    await deps.cache.invalidate({ groups: [CACHE_GROUPS.announcements] });
    return loadOne(created.toObject(), principal.userId);
  }

  async function update(
    id: string,
    input: UpdateAnnouncementRequest,
    principal: AuthenticatedPrincipal,
  ): Promise<AnnouncementDto> {
    const existing = await getRow(id);
    if (existing.state === "archived") {
      throw invalidStateTransition("An archived announcement cannot be edited");
    }

    const audience = input.audience ?? existing.audience;
    const scopeType = input.scopeType ?? existing.scopeType;
    const scopeId =
      input.scopeId === undefined
        ? (existing.scopeId?.toHexString() ?? null)
        : input.scopeId;
    if (scopeType !== "none" && !scopeId) {
      throw validationError("Select the target record for the chosen scope", [
        { path: "scopeId", code: "custom", message: "Select the target record" },
      ]);
    }
    if (scopeType === "none" && scopeId) {
      throw validationError("A scope identifier requires a scope type", [
        { path: "scopeId", code: "custom", message: "Remove the target record" },
      ]);
    }

    const patch: Record<string, unknown> = {
      updatedBy: oid(principal.userId),
      audienceKey: buildAudienceKey({ audience, scopeType, scopeId }),
    };
    if (input.title !== undefined) patch["title"] = input.title;
    if (input.body !== undefined) patch["body"] = input.body;
    if (input.audience !== undefined) patch["audience"] = audience;
    if (input.scopeType !== undefined) patch["scopeType"] = scopeType;
    if (input.scopeId !== undefined || input.scopeType !== undefined) {
      patch["scopeId"] = oid(scopeId);
    }
    if (input.priority !== undefined) patch["priority"] = input.priority;
    if (input.pinned !== undefined) patch["pinned"] = input.pinned;
    if (input.expiresAt !== undefined) {
      patch["expiresAt"] = input.expiresAt ? new Date(input.expiresAt) : null;
    }
    if (input.attachmentUrl !== undefined) patch["attachmentUrl"] = input.attachmentUrl;

    const updated = await AnnouncementModel.findByIdAndUpdate(existing._id, { $set: patch }, {
      new: true,
    }).lean<AnnouncementRow | null>();
    if (!updated) throw notFound("Announcement", id);

    await deps.audit.recordStandalone({
      action: "announcement.updated",
      resourceType: ANNOUNCEMENT_RESOURCE,
      resourceId: toId(updated._id),
      resourceLabel: updated.title,
      actor: { userId: principal.userId, role: principal.primaryRole },
      changes: Object.keys(patch)
        .filter((field) => field !== "updatedBy")
        .map((field) => ({
          field,
          before: (existing as unknown as Record<string, unknown>)[field] ?? null,
          after: patch[field] ?? null,
        })),
    });

    await deps.cache.invalidate({ groups: [CACHE_GROUPS.announcements] });
    return loadOne(updated, principal.userId);
  }

  async function publish(id: string, principal: AuthenticatedPrincipal): Promise<AnnouncementDto> {
    const existing = await getRow(id);
    if (existing.state === "archived") {
      throw invalidStateTransition("An archived announcement cannot be published");
    }
    if (existing.state === "published") {
      return loadOne(existing, principal.userId);
    }
    const updated = await AnnouncementModel.findByIdAndUpdate(
      existing._id,
      {
        $set: {
          state: "published",
          publishedAt: new Date(),
          publishedByUserId: oid(principal.userId),
          updatedBy: oid(principal.userId),
        },
      },
      { new: true },
    ).lean<AnnouncementRow | null>();
    if (!updated) throw notFound("Announcement", id);

    await deps.audit.recordStandalone({
      action: "announcement.published",
      resourceType: ANNOUNCEMENT_RESOURCE,
      resourceId: toId(updated._id),
      resourceLabel: updated.title,
      actor: { userId: principal.userId, role: principal.primaryRole },
      changes: [{ field: "state", before: existing.state, after: "published" }],
    });
    await deps.cache.invalidate({ groups: [CACHE_GROUPS.announcements] });
    return loadOne(updated, principal.userId);
  }

  async function archive(
    id: string,
    principal: AuthenticatedPrincipal,
    reason?: string,
  ): Promise<AnnouncementDto> {
    const existing = await getRow(id);
    if (existing.state === "archived") return loadOne(existing, principal.userId);

    const updated = await AnnouncementModel.findByIdAndUpdate(
      existing._id,
      {
        $set: {
          state: "archived",
          status: "archived",
          archivedAt: new Date(),
          archivedBy: oid(principal.userId),
          archiveReason: reason ?? null,
          updatedBy: oid(principal.userId),
        },
      },
      { new: true },
    ).lean<AnnouncementRow | null>();
    if (!updated) throw notFound("Announcement", id);

    await deps.audit.recordStandalone({
      action: "announcement.archived",
      resourceType: ANNOUNCEMENT_RESOURCE,
      resourceId: toId(updated._id),
      resourceLabel: updated.title,
      actor: { userId: principal.userId, role: principal.primaryRole },
      reason: reason ?? null,
      changes: [{ field: "state", before: existing.state, after: "archived" }],
    });
    await deps.cache.invalidate({ groups: [CACHE_GROUPS.announcements] });
    return loadOne(updated, principal.userId);
  }

  // ————————————————————————————— reads —————————————————————————————

  async function listForViewer(
    principal: AuthenticatedPrincipal,
    query: ListAnnouncementsQuery,
  ): Promise<AnnouncementPage> {
    const { audienceTokens, scopeTokens } = await viewerTokenSets(principal);
    const tokens = buildViewerTokens({ audienceTokens, scopeTokens });
    const filter: Record<string, unknown> = {
      state: "published",
      ...baseFilter(query),
      $and: [
        ...((baseFilter(query)["$and"] as unknown[]) ?? []),
        { $or: audienceFilter(tokens) },
        notExpiredClause(),
      ],
    };
    return runList(filter, query, principal.userId);
  }

  async function listForAdmin(query: ListAnnouncementsQuery): Promise<AnnouncementPage> {
    const filter = baseFilter(query);
    if (query.state) filter["state"] = query.state;
    if (!query.includeExpired) {
      filter["$and"] = [...((filter["$and"] as unknown[]) ?? []), notExpiredClause()];
    }
    return runList(filter, query, null);
  }

  async function markRead(
    userId: string,
    announcementIds: readonly string[],
  ): Promise<{ updated: number }> {
    const userObjectId = oid(userId);
    const ids = announcementIds
      .map((value) => oid(value))
      .filter((value): value is Types.ObjectId => value !== null);
    if (!userObjectId || ids.length === 0) return { updated: 0 };

    // Index: the unique `{ announcementId, userId }` key makes this an upsert per
    // row that is a no-op when the marker already exists, so marking twice is safe.
    const result = await AnnouncementReadModel.bulkWrite(
      ids.map((announcementId) => ({
        updateOne: {
          filter: { announcementId, userId: userObjectId },
          update: { $setOnInsert: { announcementId, userId: userObjectId, readAt: new Date() } },
          upsert: true,
        },
      })),
      { ordered: false },
    );
    return { updated: (result.upsertedCount ?? 0) + (result.modifiedCount ?? 0) };
  }

  async function recentForViewer(
    principal: AuthenticatedPrincipal,
    limit: number,
  ): Promise<AnnouncementDto[]> {
    const bounded = Math.min(20, Math.max(1, limit));
    const result = await deps.cache.getOrLoad(
      {
        // The group version covers announcement writes; the domain is per viewer so
        // one reader's list does not evict another's.
        group: CACHE_GROUPS.announcements,
        domain: recentDomain(principal.userId),
        parts: [bounded],
      },
      {
        ttlSeconds: deps.env.CACHE_ACADEMIC_METADATA_TTL_SECONDS,
        load: async () => {
          const page = await listForViewer(principal, {
            page: 1,
            pageSize: bounded,
            sortBy: "publishedAt",
            sortDir: "desc",
            pinnedFirst: true,
            includeExpired: false,
          });
          return page.items;
        },
      },
    );
    return result.value;
  }

  logger.debug({ module: "announcements" }, "announcements service initialised");

  return {
    create,
    update,
    publish,
    archive,
    listForViewer,
    listForAdmin,
    markRead,
    recentForViewer,
  };
}

/** Re-exported so route modules can build the pagination block consistently. */
export { buildPaginationMeta };

/** Thrown when a caller asks for a scope type the service does not know about. */
export function unsupportedScope(scopeType: string): Error {
  return academicRuleViolation(`Unsupported announcement scope ${scopeType}`);
}

/** True when the identifier belongs to this module's audience-token grammar. */
export function isAnnouncementAudienceToken(value: string): boolean {
  return ["institution", "student", "faculty", "administrator"].some(
    (token) => value === token || value.startsWith(`${token}:`),
  );
}
