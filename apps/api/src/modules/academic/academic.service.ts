import { Types, type ClientSession, type Model } from "mongoose";
import { type z } from "zod";

import {
  type createAcademicTermRequestSchema,
  type createAcademicYearRequestSchema,
  type createBatchRequestSchema,
  type createDepartmentRequestSchema,
  type createProgrammeRequestSchema,
  type createSectionRequestSchema,
  type updateAcademicTermRequestSchema,
  type updateAcademicYearRequestSchema,
  type updateBatchRequestSchema,
  type updateDepartmentRequestSchema,
  type updateProgrammeRequestSchema,
  type updateSectionRequestSchema,
  type AcademicStructureTree,
  type AcademicTermDto,
  type AcademicYearDto,
  type BatchDto,
  type DepartmentDto,
  type ProgrammeDto,
  type SectionDto,
} from "@ams/contracts";

import { CACHE_GROUPS, structureDomains } from "../../infra/cache/domains.js";
import {
  duplicateRecord,
  notFound,
  referentialIntegrity,
  validationError,
} from "../../infra/errors/app-error.js";
import { withTransaction } from "../../infra/mongo.js";
import { toId } from "../../infra/serialisation.js";
import { diffFields } from "../audit/audit.service.js";
import type { Deps } from "../module-deps.js";
import { CourseModel } from "../courses/course.model.js";
import { CourseOfferingModel } from "../courses/course-offering.model.js";
import { StudentProfileModel } from "../users/student-profile.model.js";
import { UserModel } from "../users/user.model.js";
import {
  AcademicTermModel,
  AcademicYearModel,
  BatchModel,
  DepartmentModel,
  ProgrammeModel,
  SectionModel,
} from "./academic.model.js";
import {
  serialiseAcademicTerm,
  serialiseAcademicYear,
  serialiseBatch,
  serialiseDepartment,
  serialiseProgramme,
  serialiseSection,
  type AcademicTermSource,
  type AcademicYearSource,
  type BatchSource,
  type DepartmentSource,
  type ProgrammeSource,
  type SectionSource,
} from "./academic.serialiser.js";

/**
 * Academic structure service.
 *
 * Six structural collections share one lifecycle — create, edit, archive — and one
 * cache group, so they are served by one service with an explicit per-kind table
 * rather than six near-identical services. The table is where the differences live:
 * which foreign keys must exist, which fields a client may write, which index the
 * list query uses.
 *
 * Two invariants are enforced here that the database alone cannot express:
 *
 *  - **At most one current year / term.** Promotion runs inside a transaction and
 *    demotes the incumbent first; a partial unique index is the last-resort guard
 *    against two concurrent promotions.
 *  - **Already-referenced structure is never archived.** Archiving a department
 *    that still owns active courses would orphan them, so the count of dependants
 *    is checked first and reported by name.
 */

// ————————————————————————————— Public types —————————————————————————————

export const ACADEMIC_KINDS = [
  "department",
  "programme",
  "academicYear",
  "academicTerm",
  "batch",
  "section",
] as const;
export type AcademicKind = (typeof ACADEMIC_KINDS)[number];

export type AcademicRecordDto =
  | DepartmentDto
  | ProgrammeDto
  | AcademicYearDto
  | AcademicTermDto
  | BatchDto
  | SectionDto;

export type AcademicCreateInput =
  | z.infer<typeof createDepartmentRequestSchema>
  | z.infer<typeof createProgrammeRequestSchema>
  | z.infer<typeof createAcademicYearRequestSchema>
  | z.infer<typeof createAcademicTermRequestSchema>
  | z.infer<typeof createBatchRequestSchema>
  | z.infer<typeof createSectionRequestSchema>;

export type AcademicUpdateInput =
  | z.infer<typeof updateDepartmentRequestSchema>
  | z.infer<typeof updateProgrammeRequestSchema>
  | z.infer<typeof updateAcademicYearRequestSchema>
  | z.infer<typeof updateAcademicTermRequestSchema>
  | z.infer<typeof updateBatchRequestSchema>
  | z.infer<typeof updateSectionRequestSchema>;

export interface AcademicListQuery {
  readonly page: number;
  readonly pageSize: number;
  readonly sortBy?: string;
  readonly sortDir: "asc" | "desc";
  readonly search?: string;
  readonly status?: "active" | "archived";
  readonly departmentId?: string;
  readonly programmeId?: string;
  readonly academicYearId?: string;
  readonly batchId?: string;
}

export interface AcademicListResult {
  readonly items: AcademicRecordDto[];
  readonly total: number;
}

export interface AcademicService {
  getStructureTree(): Promise<AcademicStructureTree>;
  list(kind: AcademicKind, query: AcademicListQuery): Promise<AcademicListResult>;
  get(kind: AcademicKind, id: string): Promise<AcademicRecordDto>;
  create(kind: AcademicKind, input: AcademicCreateInput, actorUserId: string | null): Promise<AcademicRecordDto>;
  update(
    kind: AcademicKind,
    id: string,
    input: AcademicUpdateInput,
    actorUserId: string | null,
  ): Promise<AcademicRecordDto>;
  archive(
    kind: AcademicKind,
    id: string,
    reason: string,
    actorUserId: string | null,
  ): Promise<AcademicRecordDto>;
  countStudentsPerSection(sectionIds: readonly string[]): Promise<Map<string, number>>;
  assertSectionBelongsToBatch(sectionId: string, batchId: string): Promise<void>;
  assertTermBelongsToYear(termId: string, academicYearId: string): Promise<void>;
  ensureSingleCurrent(
    kind: "academicYear" | "academicTerm",
    id: string,
    session: ClientSession | null,
  ): Promise<void>;
}

// ————————————————————————————— Internals —————————————————————————————

/** Every model is addressed through this shape so the per-kind table stays uniform. */
type AnyModel = Model<Record<string, unknown>>;

interface PopulateSpec {
  readonly path: string;
  readonly select: string;
}

interface KindConfig {
  readonly kind: AcademicKind;
  /** Singular noun used in error messages and the audit resource type. */
  readonly label: string;
  readonly auditResourceType: string;
  readonly model: AnyModel;
  readonly populate: readonly PopulateSpec[];
  readonly defaultSort: Record<string, 1 | -1>;
  readonly sortable: readonly string[];
  /** Query fields that map directly onto a column, used to build the list filter. */
  readonly filterFields: readonly (keyof AcademicListQuery)[];
  readonly serialise: (doc: Record<string, unknown>, studentCount: number) => AcademicRecordDto;
}

const asModel = (value: unknown): AnyModel => value as AnyModel;

const KIND_CONFIG: Record<AcademicKind, KindConfig> = {
  department: {
    kind: "department",
    label: "Department",
    auditResourceType: "department",
    model: asModel(DepartmentModel),
    populate: [{ path: "headFacultyId", select: "name email" }],
    defaultSort: { name: 1 },
    sortable: ["code", "name", "createdAt", "updatedAt"],
    filterFields: [],
    serialise: (doc, count) => serialiseDepartment(doc as unknown as DepartmentSource),
  },
  programme: {
    kind: "programme",
    label: "Programme",
    auditResourceType: "programme",
    model: asModel(ProgrammeModel),
    populate: [{ path: "departmentId", select: "code name" }],
    defaultSort: { name: 1 },
    sortable: ["code", "name", "durationYears", "createdAt", "updatedAt"],
    filterFields: ["departmentId"],
    serialise: (doc) => serialiseProgramme(doc as unknown as ProgrammeSource),
  },
  academicYear: {
    kind: "academicYear",
    label: "Academic year",
    auditResourceType: "academic_year",
    model: asModel(AcademicYearModel),
    populate: [],
    defaultSort: { startDate: -1 },
    sortable: ["code", "name", "startDate", "endDate", "createdAt", "updatedAt"],
    filterFields: [],
    serialise: (doc) => serialiseAcademicYear(doc as unknown as AcademicYearSource),
  },
  academicTerm: {
    kind: "academicTerm",
    label: "Academic term",
    auditResourceType: "academic_term",
    model: asModel(AcademicTermModel),
    populate: [{ path: "academicYearId", select: "code name" }],
    defaultSort: { sequence: 1 },
    sortable: ["code", "name", "sequence", "startDate", "endDate", "createdAt", "updatedAt"],
    filterFields: ["academicYearId"],
    serialise: (doc) => serialiseAcademicTerm(doc as unknown as AcademicTermSource),
  },
  batch: {
    kind: "batch",
    label: "Batch",
    auditResourceType: "batch",
    model: asModel(BatchModel),
    populate: [{ path: "programmeId", select: "code name" }],
    defaultSort: { admissionYear: -1 },
    sortable: ["code", "name", "admissionYear", "createdAt", "updatedAt"],
    filterFields: ["programmeId"],
    serialise: (doc) => serialiseBatch(doc as unknown as BatchSource),
  },
  section: {
    kind: "section",
    label: "Section",
    auditResourceType: "section",
    model: asModel(SectionModel),
    populate: [
      { path: "batchId", select: "code name" },
      { path: "programmeId", select: "code name" },
      { path: "advisorFacultyId", select: "name email" },
    ],
    defaultSort: { code: 1 },
    sortable: ["code", "name", "capacity", "createdAt", "updatedAt"],
    filterFields: ["batchId", "programmeId"],
    serialise: (doc, count) => serialiseSection(doc as unknown as SectionSource, count),
  },
};

/** Attaches the transaction session only when one exists (Mongoose rejects `session: null`). */
function withSession<T extends object>(
  session: ClientSession | null,
  options: T,
): T & { session?: ClientSession } {
  return session ? { ...options, session } : options;
}

/** Mongo's duplicate-key error, surfaced by the unique indexes as the final guard. */
function isDuplicateKeyError(error: unknown): boolean {
  return (
    typeof error === "object" &&
    error !== null &&
    ((error as { code?: unknown }).code === 11000 ||
      (error as { code?: unknown }).code === 11001)
  );
}

/** Escapes a user-supplied search term before it reaches a regular expression. */
function escapeRegex(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

const oidList = (ids: readonly string[]): Types.ObjectId[] => ids.map((id) => new Types.ObjectId(id));

/**
 * Reads a string field out of a lean record.
 *
 * `record["code"]` is typed `unknown`, so `String(...)` on it would happily produce
 * `[object Object]` if a projection ever changed. Narrowing to a string and falling back to
 * the empty string keeps an audit label honest rather than garbage.
 */
function textOf(record: Record<string, unknown>, key: string): string {
  const value = record[key];
  return typeof value === "string" ? value : "";
}

export function createAcademicService(deps: Deps): AcademicService {
  const { logger, mongo } = deps;

  // ————————————————————————— Student counts —————————————————————————

  /**
   * Active students per section in one aggregation.
   *
   * Uses the `{ sectionId: 1, status: 1 }` index on `student_profiles`, which is
   * exactly this access pattern: equality on both keys, grouped by section. The
   * alternative — asking each section for its count — is the N+1 query that makes
   * a structure tree slow once a university has a few hundred sections.
   */
  async function countStudentsPerSection(sectionIds: readonly string[]): Promise<Map<string, number>> {
    const counts = new Map<string, number>();
    if (sectionIds.length === 0) return counts;

    const rows = await StudentProfileModel.aggregate<{ _id: Types.ObjectId; count: number }>([
      { $match: { sectionId: { $in: oidList(sectionIds) }, status: "active" } },
      { $group: { _id: "$sectionId", count: { $sum: 1 } } },
    ]);

    for (const row of rows) counts.set(toId(row._id), row.count);
    return counts;
  }

  // ————————————————————————— Reference assertions —————————————————————————

  async function assertSectionBelongsToBatch(sectionId: string, batchId: string): Promise<void> {
    // Primary key lookup, then a value comparison; no join is needed because the
    // section already carries its batch.
    const section = await SectionModel.findById(sectionId).select("batchId code").lean();
    if (!section) throw referentialIntegrity(`Section ${sectionId} does not exist`);
    if (toId(section.batchId) !== batchId) {
      throw referentialIntegrity(
        `Section ${section.code} belongs to a different batch; a section cannot be moved between batches`,
      );
    }
  }

  async function assertTermBelongsToYear(termId: string, academicYearId: string): Promise<void> {
    const term = await AcademicTermModel.findById(termId).select("academicYearId code").lean();
    if (!term) throw referentialIntegrity(`Academic term ${termId} does not exist`);
    if (toId(term.academicYearId) !== academicYearId) {
      throw referentialIntegrity(`Academic term ${term.code} does not belong to the selected academic year`);
    }
  }

  async function assertUserExists(userId: string, what: string): Promise<void> {
    const exists = await UserModel.exists({ _id: new Types.ObjectId(userId), status: "active" });
    if (!exists) throw referentialIntegrity(`The selected ${what} account does not exist or is not active`);
  }

  async function assertDepartmentExists(departmentId: string): Promise<void> {
    const exists = await DepartmentModel.exists({
      _id: new Types.ObjectId(departmentId),
      status: "active",
    });
    if (!exists) throw referentialIntegrity("The selected department does not exist or has been archived");
  }

  async function assertProgrammeExists(programmeId: string): Promise<void> {
    const exists = await ProgrammeModel.exists({
      _id: new Types.ObjectId(programmeId),
      status: "active",
    });
    if (!exists) throw referentialIntegrity("The selected programme does not exist or has been archived");
  }

  async function assertBatchExists(batchId: string): Promise<void> {
    const exists = await BatchModel.exists({ _id: new Types.ObjectId(batchId), status: "active" });
    if (!exists) throw referentialIntegrity("The selected batch does not exist or has been archived");
  }

  async function assertAcademicYearExists(academicYearId: string): Promise<void> {
    const exists = await AcademicYearModel.exists({
      _id: new Types.ObjectId(academicYearId),
      status: "active",
    });
    if (!exists) throw referentialIntegrity("The selected academic year does not exist or has been archived");
  }

  /**
   * Promotes one year or term to "current" and demotes the incumbent.
   *
   * Runs inside the caller's transaction so the demotion and the promotion commit
   * together: a crash between them would otherwise leave either zero or two current
   * records. The `_id: { $ne: id }` guard avoids touching the target row.
   */
  async function ensureSingleCurrent(
    kind: "academicYear" | "academicTerm",
    id: string,
    session: ClientSession | null,
  ): Promise<void> {
    const model: AnyModel = asModel(kind === "academicYear" ? AcademicYearModel : AcademicTermModel);
    const target = new Types.ObjectId(id);
    await model.updateMany(
      { isCurrent: true, _id: { $ne: target } },
      { $set: { isCurrent: false } },
      withSession(session, {}),
    );
    await model.updateOne({ _id: target }, { $set: { isCurrent: true } }, withSession(session, {}));
  }

  // ————————————————————————— List / get —————————————————————————

  function buildFilter(kind: AcademicKind, query: AcademicListQuery): Record<string, unknown> {
    const config = KIND_CONFIG[kind];
    const filter: Record<string, unknown> = {};
    if (query.status) filter["status"] = query.status;
    for (const field of config.filterFields) {
      const value = query[field];
      if (typeof value === "string" && value.length > 0) {
        filter[field] = new Types.ObjectId(value);
      }
    }
    if (query.search) {
      // Regex because the structural collections are small (tens to hundreds of
      // rows) and unanchored code/name lookups are the only search the admin UI
      // performs; the term is escaped and length-bounded by the contract.
      const term = escapeRegex(query.search);
      filter["$or"] = [
        { code: { $regex: term, $options: "i" } },
        { name: { $regex: term, $options: "i" } },
      ];
    }
    return filter;
  }

  function resolveSort(
    kind: AcademicKind,
    query: AcademicListQuery,
  ): Record<string, 1 | -1> {
    const config = KIND_CONFIG[kind];
    if (!query.sortBy) return config.defaultSort;
    if (!config.sortable.includes(query.sortBy)) {
      throw validationError(`“${query.sortBy}” is not a sortable field`, [
        { path: "sortBy", code: "invalid_enum_value", message: "Choose a supported sort field" },
      ]);
    }
    return { [query.sortBy]: query.sortDir === "asc" ? 1 : -1 };
  }

  async function attachStudentCounts(
    kind: AcademicKind,
    docs: Record<string, unknown>[],
  ): Promise<Map<string, number>> {
    if (kind !== "section") return new Map();
    return countStudentsPerSection(docs.map((doc) => toId(doc["_id"])));
  }

  function serialiseDocs(
    kind: AcademicKind,
    docs: Record<string, unknown>[],
    counts: Map<string, number>,
  ): AcademicRecordDto[] {
    const config = KIND_CONFIG[kind];
    return docs.map((doc) => config.serialise(doc, counts.get(toId(doc["_id"])) ?? 0));
  }

  async function loadOne(kind: AcademicKind, id: string): Promise<Record<string, unknown>> {
    const config = KIND_CONFIG[kind];
    let query = config.model.findById(id);
    for (const spec of config.populate) query = query.populate(spec.path, spec.select);
    const doc = (await query.lean()) as Record<string, unknown> | null;
    if (!doc) throw notFound(config.label, id);
    return doc;
  }

  async function list(kind: AcademicKind, query: AcademicListQuery): Promise<AcademicListResult> {
    const config = KIND_CONFIG[kind];
    const filter = buildFilter(kind, query);
    const sort = resolveSort(kind, query);
    const skip = (query.page - 1) * query.pageSize;

    // `countDocuments` + a bounded page: the page query is served by the per-kind
    // compound indexes declared in `academic.model.ts`.
    let findQuery = config.model.find(filter).sort(sort).skip(skip).limit(query.pageSize);
    for (const spec of config.populate) findQuery = findQuery.populate(spec.path, spec.select);

    const [docs, total] = await Promise.all([
      findQuery.lean() as Promise<Record<string, unknown>[]>,
      config.model.countDocuments(filter),
    ]);

    const counts = await attachStudentCounts(kind, docs);
    return { items: serialiseDocs(kind, docs, counts), total };
  }

  async function get(kind: AcademicKind, id: string): Promise<AcademicRecordDto> {
    const doc = await loadOne(kind, id);
    const counts = await attachStudentCounts(kind, [doc]);
    return serialiseDocs(kind, [doc], counts)[0];
  }

  // ————————————————————————— Dependency guards —————————————————————————

  interface Dependant {
    readonly description: string;
    readonly count: number;
  }

  /**
   * Counts the live records that make an archive unsafe.
   *
   * Every count is an equality query on a compound index that already exists
   * (`{ departmentId: 1, status: 1 }` on programmes and courses, `{ sectionId: 1,
   * status: 1 }` on student profiles, and so on), so this runs in a handful of
   * indexed counts even for a large university.
   */
  async function findDependants(kind: AcademicKind, id: string): Promise<Dependant[]> {
    const oid = new Types.ObjectId(id);
    const dependants: Dependant[] = [];

    if (kind === "department") {
      const [programmes, courses, offerings] = await Promise.all([
        ProgrammeModel.countDocuments({ departmentId: oid, status: "active" }),
        CourseModel.countDocuments({ departmentId: oid, status: "active" }),
        CourseOfferingModel.countDocuments({ departmentId: oid, status: "active" }),
      ]);
      dependants.push(
        { description: "active programmes", count: programmes },
        { description: "active courses", count: courses },
        { description: "active course offerings", count: offerings },
      );
      if (programmes > 0) {
        const programmeIds = await ProgrammeModel.find({ departmentId: oid, status: "active" })
          .select("_id")
          .lean();
        dependants.push({
          description: "active students", count: await StudentProfileModel.countDocuments({
            programmeId: { $in: programmeIds.map((row) => row._id) },
            status: "active",
          }),
        });
      }
    }

    if (kind === "programme") {
      const [batches, offerings, students] = await Promise.all([
        BatchModel.countDocuments({ programmeId: oid, status: "active" }),
        CourseOfferingModel.countDocuments({ programmeId: oid, status: "active" }),
        StudentProfileModel.countDocuments({ programmeId: oid, status: "active" }),
      ]);
      dependants.push(
        { description: "active batches", count: batches },
        { description: "active course offerings", count: offerings },
        { description: "active students", count: students },
      );
    }

    if (kind === "batch") {
      const [sections, students] = await Promise.all([
        SectionModel.countDocuments({ batchId: oid, status: "active" }),
        StudentProfileModel.countDocuments({ batchId: oid, status: "active" }),
      ]);
      dependants.push(
        { description: "active sections", count: sections },
        { description: "active students", count: students },
      );
    }

    if (kind === "section") {
      const [offerings, students] = await Promise.all([
        CourseOfferingModel.countDocuments({ sectionId: oid, status: "active" }),
        StudentProfileModel.countDocuments({ sectionId: oid, status: "active" }),
      ]);
      dependants.push(
        { description: "active course offerings", count: offerings },
        { description: "active students", count: students },
      );
    }

    if (kind === "academicYear") {
      dependants.push({
        description: "active academic terms", count: await AcademicTermModel.countDocuments({ academicYearId: oid, status: "active" }),
      });
    }

    if (kind === "academicTerm") {
      dependants.push({
        description: "active course offerings", count: await CourseOfferingModel.countDocuments({ termId: oid, status: "active" }),
      });
    }

    return dependants.filter((entry) => entry.count > 0);
  }

  async function assertArchivable(kind: AcademicKind, id: string, label: string): Promise<void> {
    const dependants = await findDependants(kind, id);
    if (dependants.length === 0) return;
    const detail = dependants.map((entry) => `${entry.count} ${entry.description}`).join(", ");
    throw referentialIntegrity(
      `Cannot archive ${KIND_CONFIG[kind].label.toLowerCase()} ${label} while it still has ${detail}. ` +
        "Archive or reassign those records first.",
    );
  }

  // ————————————————————————— Writes —————————————————————————

  function auditKind(
    kind: AcademicKind,
    action: "academic_structure.created" | "academic_structure.updated" | "academic_structure.archived",
  ) {
    return {
      action,
      resourceType: KIND_CONFIG[kind].auditResourceType,
    } as const;
  }

  async function create(
    kind: AcademicKind,
    input: AcademicCreateInput,
    actorUserId: string | null,
  ): Promise<AcademicRecordDto> {
    // The transaction returns the new identifier rather than the DTO: an
    // uncommitted write is not visible to a read issued outside the session, so
    // the response is loaded after the commit.
    const createdId = await withTransaction(
      mongo,
      async (session) => {
        let document: Record<string, unknown>;

        switch (kind) {
          case "department": {
            const value = input as z.infer<typeof createDepartmentRequestSchema>;
            if (value.headFacultyId) await assertUserExists(value.headFacultyId, "faculty");
            document = {
              code: value.code,
              name: value.name,
              shortName: value.shortName ?? null,
              headFacultyId: value.headFacultyId ?? null,
              createdBy: actorUserId,
              updatedBy: actorUserId,
            };
            break;
          }
          case "programme": {
            const value = input as z.infer<typeof createProgrammeRequestSchema>;
            await assertDepartmentExists(value.departmentId);
            document = {
              code: value.code,
              name: value.name,
              shortName: value.shortName ?? null,
              departmentId: new Types.ObjectId(value.departmentId),
              durationYears: value.durationYears,
              totalTerms: value.totalTerms ?? null,
              createdBy: actorUserId,
              updatedBy: actorUserId,
            };
            break;
          }
          case "academicYear": {
            const value = input as z.infer<typeof createAcademicYearRequestSchema>;
            if (value.startDate >= value.endDate) {
              throw validationError("The end date must be after the start date", [
                { path: "endDate", code: "custom", message: "The end date must be after the start date" },
              ]);
            }
            document = {
              code: value.code,
              name: value.name,
              startDate: value.startDate,
              endDate: value.endDate,
              isCurrent: value.isCurrent,
            };
            break;
          }
          case "academicTerm": {
            const value = input as z.infer<typeof createAcademicTermRequestSchema>;
            await assertAcademicYearExists(value.academicYearId);
            if (value.startDate >= value.endDate) {
              throw validationError("The end date must be after the start date", [
                { path: "endDate", code: "custom", message: "The end date must be after the start date" },
              ]);
            }
            document = {
              academicYearId: new Types.ObjectId(value.academicYearId),
              code: value.code,
              name: value.name,
              sequence: value.sequence,
              startDate: value.startDate,
              endDate: value.endDate,
              isCurrent: value.isCurrent,
            };
            break;
          }
          case "batch": {
            const value = input as z.infer<typeof createBatchRequestSchema>;
            await assertProgrammeExists(value.programmeId);
            document = {
              code: value.code,
              name: value.name,
              programmeId: new Types.ObjectId(value.programmeId),
              admissionYear: value.admissionYear,
              expectedGraduationYear: value.expectedGraduationYear ?? null,
            };
            break;
          }
          case "section": {
            const value = input as z.infer<typeof createSectionRequestSchema>;
            await assertBatchExists(value.batchId);
            if (value.advisorFacultyId) await assertUserExists(value.advisorFacultyId, "faculty");
            // `programmeId` is denormalised from the batch server-side; a
            // client-supplied value is never read, so a section cannot claim a
            // programme its batch does not belong to.
            const batch = await BatchModel.findById(value.batchId).select("programmeId").lean();
            if (!batch) throw referentialIntegrity("The selected batch no longer exists");
            document = {
              batchId: new Types.ObjectId(value.batchId),
              code: value.code,
              name: value.name,
              capacity: value.capacity ?? null,
              advisorFacultyId: value.advisorFacultyId ?? null,
              programmeId: batch.programmeId,
            };
            break;
          }
        }

        const config = KIND_CONFIG[kind];
        let created: Record<string, unknown>;
        try {
          const inserted = session
            ? await config.model.create([document], { session })
            : await config.model.create(document);
          const row = Array.isArray(inserted) ? inserted[0] : inserted;
          created = (row as unknown as { toObject: () => Record<string, unknown> }).toObject();
        } catch (error) {
          if (isDuplicateKeyError(error)) {
            throw duplicateRecord(`${config.label} already exists with this code or combination`);
          }
          throw error;
        }

        if (kind === "academicYear" || kind === "academicTerm") {
          if ((document["isCurrent"] as boolean) === true) {
            await ensureSingleCurrent(kind, toId(created["_id"]), session);
          }
        }

        await deps.audit.record({
          ...auditKind(kind, "academic_structure.created"),
          resourceId: toId(created["_id"]),
          resourceLabel: String(textOf(created, "code")),
          actor: { userId: actorUserId },
          changes: diffFields({}, document),
          session,
        });

        return toId(created["_id"]);
      },
      { logger, label: `academic.create.${kind}` },
    );

    await deps.cache.invalidate({ groups: [CACHE_GROUPS.academicStructure, CACHE_GROUPS.users] });
    return get(kind, createdId);
  }

  async function update(
    kind: AcademicKind,
    id: string,
    input: AcademicUpdateInput,
    actorUserId: string | null,
  ): Promise<AcademicRecordDto> {
    await withTransaction(
      mongo,
      async (session) => {
        const config = KIND_CONFIG[kind];
        const before = (await config.model.findById(id).lean()) as Record<string, unknown> | null;
        if (!before) throw notFound(config.label, id);

        const patch: Record<string, unknown> = {};
        const assign = (field: string, value: unknown): void => {
          if (value !== undefined) patch[field] = value;
        };

        switch (kind) {
          case "department": {
            const value = input as z.infer<typeof updateDepartmentRequestSchema>;
            if (value.headFacultyId) await assertUserExists(value.headFacultyId, "faculty");
            assign("code", value.code);
            assign("name", value.name);
            assign("shortName", value.shortName);
            assign("headFacultyId", value.headFacultyId);
            break;
          }
          case "programme": {
            const value = input as z.infer<typeof updateProgrammeRequestSchema>;
            if (value.departmentId) await assertDepartmentExists(value.departmentId);
            assign("code", value.code);
            assign("name", value.name);
            assign("shortName", value.shortName);
            assign("departmentId", value.departmentId && new Types.ObjectId(value.departmentId));
            assign("durationYears", value.durationYears);
            assign("totalTerms", value.totalTerms);
            break;
          }
          case "academicYear": {
            const value = input as z.infer<typeof updateAcademicYearRequestSchema>;
            assign("code", value.code);
            assign("name", value.name);
            assign("startDate", value.startDate);
            assign("endDate", value.endDate);
            // The contract's partial schema re-applies the `false` default to an
            // omitted `isCurrent`, so only an explicit promotion is acted upon.
            // Demotion is implicit in promoting another year.
            if (value.isCurrent === true) patch["isCurrent"] = true;
            const startDate = (patch["startDate"] ?? before["startDate"]) as string;
            const endDate = (patch["endDate"] ?? before["endDate"]) as string;
            if (startDate >= endDate) {
              throw validationError("The end date must be after the start date", [
                { path: "endDate", code: "custom", message: "The end date must be after the start date" },
              ]);
            }
            break;
          }
          case "academicTerm": {
            const value = input as z.infer<typeof updateAcademicTermRequestSchema>;
            assign("code", value.code);
            assign("name", value.name);
            assign("sequence", value.sequence);
            assign("startDate", value.startDate);
            assign("endDate", value.endDate);
            if (value.isCurrent === true) patch["isCurrent"] = true;
            const startDate = (patch["startDate"] ?? before["startDate"]) as string;
            const endDate = (patch["endDate"] ?? before["endDate"]) as string;
            if (startDate >= endDate) {
              throw validationError("The end date must be after the start date", [
                { path: "endDate", code: "custom", message: "The end date must be after the start date" },
              ]);
            }
            break;
          }
          case "batch": {
            const value = input as z.infer<typeof updateBatchRequestSchema>;
            if (value.programmeId) await assertProgrammeExists(value.programmeId);
            assign("code", value.code);
            assign("name", value.name);
            assign("programmeId", value.programmeId && new Types.ObjectId(value.programmeId));
            assign("admissionYear", value.admissionYear);
            assign("expectedGraduationYear", value.expectedGraduationYear);
            break;
          }
          case "section": {
            const value = input as z.infer<typeof updateSectionRequestSchema>;
            if (value.advisorFacultyId) await assertUserExists(value.advisorFacultyId, "faculty");
            assign("code", value.code);
            assign("name", value.name);
            assign("capacity", value.capacity);
            assign("advisorFacultyId", value.advisorFacultyId);
            break;
          }
        }

        if (Object.keys(patch).length === 0) {
          return;
        }

        // `actorFields` only exist on department/programme; adding the key to the
        // other schemas would be rejected by `strict: 'throw'`.
        if (kind === "department" || kind === "programme") patch["updatedBy"] = actorUserId;

        let updated: Record<string, unknown> | null;
        try {
          updated = (await config.model
            .findByIdAndUpdate(id, { $set: patch }, withSession(session, { new: true, runValidators: true }))
            .lean());
        } catch (error) {
          if (isDuplicateKeyError(error)) {
            throw duplicateRecord(`${config.label} already exists with this code or combination`);
          }
          throw error;
        }
        if (!updated) throw notFound(config.label, id);

        if (
          (kind === "academicYear" || kind === "academicTerm") &&
          patch["isCurrent"] === true
        ) {
          await ensureSingleCurrent(kind, id, session);
        }

        await deps.audit.record({
          ...auditKind(kind, "academic_structure.updated"),
          resourceId: id,
          resourceLabel: String(textOf(updated, "code")),
          actor: { userId: actorUserId },
          changes: diffFields(before, patch),
          session,
        });
      },
      { logger, label: `academic.update.${kind}` },
    );

    await deps.cache.invalidate({ groups: [CACHE_GROUPS.academicStructure, CACHE_GROUPS.users] });
    return get(kind, id);
  }

  async function archive(
    kind: AcademicKind,
    id: string,
    reason: string,
    actorUserId: string | null,
  ): Promise<AcademicRecordDto> {
    await withTransaction(
      mongo,
      async (session) => {
        const config = KIND_CONFIG[kind];
        const before = (await config.model.findById(id).lean()) as Record<string, unknown> | null;
        if (!before) throw notFound(config.label, id);
        if (before["status"] === "archived") return;

        await assertArchivable(kind, id, String(textOf(before, "code") || id));

        const patch = {
          status: "archived",
          archivedAt: new Date(),
          archivedBy: actorUserId ? new Types.ObjectId(actorUserId) : null,
          archiveReason: reason,
          ...(kind === "department" || kind === "programme" ? { updatedBy: actorUserId } : {}),
        };

        await config.model.updateOne({ _id: new Types.ObjectId(id) }, { $set: patch }, withSession(session, {}));

        await deps.audit.record({
          ...auditKind(kind, "academic_structure.archived"),
          resourceId: id,
          resourceLabel: String(textOf(before, "code")),
          actor: { userId: actorUserId },
          reason,
          changes: diffFields(before, patch),
          session,
        });
      },
      { logger, label: `academic.archive.${kind}` },
    );

    await deps.cache.invalidate({ groups: [CACHE_GROUPS.academicStructure, CACHE_GROUPS.users] });
    return get(kind, id);
  }

  // ————————————————————————— Structure tree —————————————————————————

  /**
   * The whole structure in one round of parallel reads.
   *
   * Seven projections plus the section-count aggregation are issued together, so
   * the response costs one network round trip regardless of the number of
   * collections. Each projection fetches only the fields its DTO carries; the
   * result is cached because structural records change a handful of times a year
   * while the cascading selects that consume this read it on every admin page load.
   */
  async function loadStructureTree(): Promise<AcademicStructureTree> {
    const baseSelect = "code name status createdAt updatedAt";

    const [departments, programmes, academicYears, academicTerms, batches, sections, currentTerm] =
      await Promise.all([
        DepartmentModel.find({}).select(`${baseSelect} shortName headFacultyId`).populate("headFacultyId", "name email").lean(),
        ProgrammeModel.find({})
          .select(`${baseSelect} shortName departmentId durationYears totalTerms`)
          .populate("departmentId", "code name")
          .sort({ name: 1 })
          .lean(),
        AcademicYearModel.find({}).select(`${baseSelect} startDate endDate isCurrent`).sort({ startDate: -1 }).lean(),
        AcademicTermModel.find({})
          .select(`${baseSelect} academicYearId sequence startDate endDate isCurrent`)
          .populate("academicYearId", "code name")
          .sort({ academicYearId: 1, sequence: 1 })
          .lean(),
        BatchModel.find({})
          .select(`${baseSelect} programmeId admissionYear expectedGraduationYear`)
          .populate("programmeId", "code name")
          .sort({ admissionYear: -1 })
          .lean(),
        SectionModel.find({})
          .select(`${baseSelect} batchId programmeId capacity advisorFacultyId`)
          .populate("batchId", "code name")
          .populate("programmeId", "code name")
          .populate("advisorFacultyId", "name email")
          .sort({ code: 1 })
          .lean(),
        AcademicTermModel.findOne({ isCurrent: true })
          .select(`${baseSelect} academicYearId sequence startDate endDate isCurrent`)
          .populate("academicYearId", "code name")
          .lean(),
      ]);

    const counts = await countStudentsPerSection(sections.map((row) => toId(row._id)));

    return {
      departments: departments.map((row) => serialiseDepartment(row as unknown as DepartmentSource)),
      programmes: programmes.map((row) => serialiseProgramme(row as unknown as ProgrammeSource)),
      academicYears: academicYears.map((row) => serialiseAcademicYear(row as unknown as AcademicYearSource)),
      academicTerms: academicTerms.map((row) => serialiseAcademicTerm(row as unknown as AcademicTermSource)),
      batches: batches.map((row) => serialiseBatch(row as unknown as BatchSource)),
      sections: sections.map((row) =>
        serialiseSection(row as unknown as SectionSource, counts.get(toId(row._id)) ?? 0),
      ),
      currentTerm: currentTerm
        ? serialiseAcademicTerm(currentTerm)
        : null,
      generatedAt: new Date().toISOString(),
    };
  }

  async function getStructureTree(): Promise<AcademicStructureTree> {
    const result = await deps.cache.getOrLoad(
      { group: CACHE_GROUPS.academicStructure, domain: structureDomains.tree },
      { ttlSeconds: deps.env.CACHE_ACADEMIC_METADATA_TTL_SECONDS, load: loadStructureTree },
    );
    return result.value;
  }

  return {
    getStructureTree,
    list,
    get,
    create,
    update,
    archive,
    countStudentsPerSection,
    assertSectionBelongsToBatch,
    assertTermBelongsToYear,
    ensureSingleCurrent,
  };
}
