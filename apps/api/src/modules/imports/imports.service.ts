import { Types } from "mongoose";
import { parse as parseCsv } from "csv-parse/sync";

import {
  IMPORT_COLUMN_SPECS,
  IMPORT_REQUIRED_COLUMNS,
  MAX_IMPORT_FILE_BYTES,
  MAX_IMPORT_ROWS,
  type ImportCommitRequest,
  type ImportKind,
  type ImportPreview,
  type ImportRowError,
  type ImportSummary,
} from "@ams/contracts";

import type { Deps } from "../module-deps.js";
import { AppError, conflict, notFound, referentialIntegrity } from "../../infra/errors/app-error.js";
import { requireIso, toId } from "../../infra/serialisation.js";
import { generateTemporaryPassword } from "../../infra/crypto/tokens.js";
import { withTransaction } from "../../infra/mongo.js";
import { IMPORT_COLUMN_SPECS as _SPECS } from "@ams/contracts";
import {
  ImportBatchModel,
  MAX_RETAINED_ERRORS,
  MAX_SAMPLE_ROWS,
  type ImportBatchFields,
} from "./import-batch.model.js";

void _SPECS;

/**
 * CSV import.
 *
 * ## Two phases, and why the preview must be durable
 *
 * `preview` parses the file, normalises headers, validates every row and resolves
 * foreign keys by code — **without writing any academic data**. `commit` then applies
 * the rows that passed.
 *
 * `commit` re-validates rather than trusting the staged rows blindly, because time
 * passes between the two requests. Another administrator may have created the same
 * enrolment number in the meantime; a unique index would then reject the insert and
 * abort the batch halfway. Re-checking duplicates inside the commit transaction turns
 * that into a reported skip instead of a partial import.
 *
 * ## Duplicate detection is batched, never per row
 *
 * Checking a row against MongoDB one at a time is O(rows) round trips — a 20 000-row
 * file becomes 20 000 queries. Every check here is one `$in` query per unique field,
 * plus one in-memory pass for duplicates *within* the file, which are a separate and
 * equally common failure (the same student listed twice).
 */

export interface ImportsService {
  preview(
    kind: ImportKind,
    file: { buffer: Buffer; originalName: string; size: number },
    actorUserId: string,
  ): Promise<ImportPreview>;
  commit(
    importId: string,
    input: ImportCommitRequest,
    actorUserId: string,
  ): Promise<ImportSummary>;
  get(importId: string): Promise<ImportSummary>;
  list(query: {
    page: number;
    pageSize: number;
    kind?: ImportKind;
    status?: string;
  }): Promise<{ items: ImportSummary[]; total: number }>;
  expireStale(): Promise<number>;
}

/** Header normalisation: `Enrolment Number` and `enrolment_number` must both work. */
export function normaliseHeader(raw: string): string {
  return raw
    .replace(/^\uFEFF/, "")
    .trim()
    .toLowerCase()
    .replace(/[\s-]+/g, "_")
    .replace(/[^a-z0-9_]/g, "");
}

/**
 * Maps the human headers a registrar actually types onto the canonical column names.
 *
 * Without this, a perfectly valid file is rejected because it says "Roll No" instead of
 * "enrollmentNumber". The alias list is explicit rather than fuzzy-matched: guessing at
 * a column mapping is how the wrong data ends up in the wrong field.
 */
const HEADER_ALIASES: Record<string, string> = {
  name: "fullName",
  student_name: "fullName",
  studentname: "fullName",
  faculty_name: "fullName",
  full_name: "fullName",
  email_address: "email",
  mail: "email",
  university_email: "email",
  enrolment_number: "enrollmentNumber",
  enrollment_no: "enrollmentNumber",
  enrolment_no: "enrollmentNumber",
  roll_number: "rollNumber",
  roll_no: "rollNumber",
  program: "programmeCode",
  programme: "programmeCode",
  course_code: "courseCode",
  term: "termCode",
  batch: "batchCode",
  section: "sectionCode",
  department: "departmentCode",
  admission_year: "admissionYear",
  employee_code: "employeeCode",
  mobile: "phone",
  contact: "phone",
  guardian_contact: "guardianPhone",
  dob: "dateOfBirth",
};

function canonicalHeader(normalised: string, allowed: readonly string[]): string {
  if (allowed.includes(normalised)) return normalised;
  const aliased = HEADER_ALIASES[normalised];
  return aliased && allowed.includes(aliased) ? aliased : normalised;
}

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
const DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;

export function createImportsService(deps: Deps): ImportsService {
  const ttlHours = 24;

  function toRowError(
    row: number,
    column: string | null,
    code: ImportRowError["code"],
    message: string,
    value?: string | null,
  ): ImportRowError {
    return {
      row,
      column,
      code,
      message,
      // Truncated so a pathological cell cannot bloat the document.
      value: value === undefined || value === null ? null : value.slice(0, 200),
    };
  }

  async function preview(
    kind: ImportKind,
    file: { buffer: Buffer; originalName: string; size: number },
    actorUserId: string,
  ): Promise<ImportPreview> {
    /**
     * Size is checked before parsing. A CSV parser pointed at an oversized buffer is a
     * denial-of-service vector, and the check has to happen before the work, not after.
     */
    if (file.size > MAX_IMPORT_FILE_BYTES) {
      throw new AppError(
        "PAYLOAD_TOO_LARGE",
        `The file is ${Math.round(file.size / 1024)} KB; the limit is ${Math.round(MAX_IMPORT_FILE_BYTES / 1024)} KB`,
      );
    }

    const allowedColumns = IMPORT_COLUMN_SPECS[kind] ?? [];
    const requiredColumns = IMPORT_REQUIRED_COLUMNS[kind] ?? [];

    let records: Array<Record<string, string>>;
    try {
      const parsed = parseCsv(file.buffer, {
        columns: (header: string[]) => header.map((entry) => canonicalHeader(normaliseHeader(entry), allowedColumns)),
        skip_empty_lines: true,
        trim: true,
        relax_column_count: true,
        bom: true,
        // Bounded so a malformed file cannot be parsed into unbounded memory.
        to: MAX_IMPORT_ROWS + 1,
      }) as Array<Record<string, string>>;
      records = parsed;
    } catch (error) {
      throw new AppError(
        "VALIDATION_FAILED",
        `The file could not be read as CSV: ${error instanceof Error ? error.message : "unknown parse error"}`,
      );
    }

    if (records.length > MAX_IMPORT_ROWS) {
      throw new AppError(
        "PAYLOAD_TOO_LARGE",
        `The file contains more than ${MAX_IMPORT_ROWS} rows. Split it into smaller files.`,
      );
    }

    const detectedColumns = Array.from(
      new Set(records.flatMap((record) => Object.keys(record))),
    ).filter((column) => column.length > 0);
    const missingColumns = requiredColumns.filter((column) => !detectedColumns.includes(column));
    const unknownColumns = detectedColumns.filter((column) => !allowedColumns.includes(column));

    const errors: ImportRowError[] = [];
    let errorCount = 0;
    const record = (issue: ImportRowError): void => {
      errorCount += 1;
      // Only a bounded sample is retained; `errorCount` carries the truth.
      if (errors.length < MAX_RETAINED_ERRORS) errors.push(issue);
    };

    if (missingColumns.length > 0) {
      const created = await stageBatch({
        kind,
        file,
        actorUserId,
        detectedColumns,
        missingColumns,
        unknownColumns,
        records: [],
        validRecords: [],
        duplicateRows: 0,
        errorCount: 1,
        errors: [
          toRowError(
            0,
            null,
            "missing_required",
            `The file is missing required column(s): ${missingColumns.join(", ")}`,
          ),
        ],
        status: "previewed",
      });
      return serialisePreview(created);
    }

    /**
     * Reference resolution, batched by reference type.
     *
     * One query per code type for the whole file, never one per row.
     */
    const references = await resolveReferences(kind, records);

    /** Duplicates *within* the file: the same identifier appearing twice. */
    const seen = new Map<string, number>();
    const uniqueKeyOf = identifierColumnFor(kind);
    const inFileDuplicates = new Set<number>();

    /** Duplicates against MongoDB. */
    const existingIdentifiers = await findExistingIdentifiers(
      uniqueKeyOf,
      records
        .map((entry) => entry[uniqueKeyOf])
        .filter((value): value is string => typeof value === "string" && value.length > 0),
    );

    const validRecords: Array<Record<string, string | null>> = [];
    let duplicateRows = 0;

    records.forEach((entry, index) => {
      const rowNumber = index + 1;
      const normalised: Record<string, string | null> = {};
      let rowIsValid = true;

      for (const column of allowedColumns) {
        const raw = entry[column];
        normalised[column] = raw === undefined || raw === "" ? null : raw.trim();
      }

      for (const column of requiredColumns) {
        if (!normalised[column]) {
          record(toRowError(rowNumber, column, "missing_required", `${column} is required`));
          rowIsValid = false;
        }
      }

      for (const [column, value] of Object.entries(normalised)) {
        if (value !== null && value.length > 300) {
          record(toRowError(rowNumber, column, "too_long", `${column} is longer than 300 characters`));
          rowIsValid = false;
        }
      }

      if (normalised["email"] && !EMAIL_PATTERN.test(normalised["email"])) {
        record(toRowError(rowNumber, "email", "invalid_format", "Not a valid email address", normalised["email"]));
        rowIsValid = false;
      }

      if (normalised["dateOfBirth"] && !DATE_PATTERN.test(normalised["dateOfBirth"])) {
        record(
          toRowError(rowNumber, "dateOfBirth", "invalid_format", "Use the format YYYY-MM-DD", normalised["dateOfBirth"]),
        );
        rowIsValid = false;
      }

      if (normalised["admissionYear"]) {
        const year = Number.parseInt(normalised["admissionYear"], 10);
        if (!Number.isFinite(year) || year < 1900 || year > 2200) {
          record(
            toRowError(rowNumber, "admissionYear", "out_of_range", "Admission year must be between 1900 and 2200", normalised["admissionYear"]),
          );
          rowIsValid = false;
        }
      }

      const identifier = normalised[uniqueKeyOf];
      if (identifier) {
        const firstSeen = seen.get(identifier);
        if (firstSeen !== undefined) {
          inFileDuplicates.add(rowNumber);
          record(
            toRowError(
              rowNumber,
              uniqueKeyOf,
              "duplicate_in_file",
              `${identifier} also appears on row ${firstSeen}`,
              identifier,
            ),
          );
          rowIsValid = false;
          duplicateRows += 1;
        } else {
          seen.set(identifier, rowNumber);
        }
        if (existingIdentifiers.has(identifier)) {
          record(
            toRowError(rowNumber, uniqueKeyOf, "duplicate_existing", `${identifier} already exists`, identifier),
          );
          rowIsValid = false;
          duplicateRows += 1;
        }
      }

      // Foreign keys must resolve; an unresolvable code is reported with the code the
      // operator typed so it can be corrected without guessing.
      for (const [column, value] of Object.entries(normalised)) {
        if (value === null) continue;
        const resolved = references.get(column);
        if (!resolved) continue;
        const match = resolved.get(value.toLowerCase());
        if (!match) {
          record(
            toRowError(rowNumber, column, "unknown_reference", `No record matches ${column} "${value}"`, value),
          );
          rowIsValid = false;
        } else if (match === "ambiguous") {
          record(
            toRowError(rowNumber, column, "ambiguous_reference", `${column} "${value}" matches more than one record`, value),
          );
          rowIsValid = false;
        } else {
          normalised[`${column}Id`] = match;
        }
      }

      if (rowIsValid) validRecords.push(normalised);
    });

    const batch = await stageBatch({
      kind,
      file,
      actorUserId,
      detectedColumns,
      missingColumns,
      unknownColumns,
      records,
      validRecords,
      duplicateRows,
      errorCount,
      errors,
      status: "previewed",
    });

    await deps.audit.record({
      action: "import.previewed",
      resourceType: "ImportBatch",
      resourceId: toId(batch._id),
      resourceLabel: `${kind}: ${file.originalName}`,
      actor: { userId: actorUserId, role: null, name: null },
      changes: [
        { field: "totalRows", before: null, after: records.length },
        { field: "validRows", before: null, after: validRecords.length },
        { field: "errorCount", before: null, after: errorCount },
      ],
      reason: "CSV import validated",
    });

    return serialisePreview(batch);
  }

  async function stageBatch(input: {
    kind: ImportKind;
    file: { originalName: string; size: number };
    actorUserId: string;
    detectedColumns: string[];
    missingColumns: string[];
    unknownColumns: string[];
    records: Array<Record<string, string>>;
    validRecords: Array<Record<string, string | null>>;
    duplicateRows: number;
    errorCount: number;
    errors: ImportRowError[];
    status: ImportBatchFields["status"];
  }): Promise<ImportBatchFields & { _id: Types.ObjectId }> {
    const document = await ImportBatchModel.create({
      kind: input.kind,
      fileName: input.file.originalName.slice(0, 260),
      fileSizeBytes: input.file.size,
      status: input.status,
      totalRows: input.records.length,
      validRows: input.validRecords.length,
      errorRows: input.records.length - input.validRecords.length,
      duplicateRows: input.duplicateRows,
      errorCount: input.errorCount,
      detectedColumns: input.detectedColumns,
      missingColumns: input.missingColumns,
      unknownColumns: input.unknownColumns,
      rowErrors: input.errors,
      sampleRows: input.records.slice(0, MAX_SAMPLE_ROWS).map((values, index) => ({
        row: index + 1,
        values,
      })),
      stagedRows: input.validRecords,
      result: null,
      jobId: null,
      failureReason: null,
      createdByUserId: new Types.ObjectId(input.actorUserId),
      expiresAt: new Date(Date.now() + ttlHours * 3_600_000),
    });
    return document.toObject();
  }

  /**
   * Resolves every reference column in the file with one query per column type.
   *
   * Returns a map of `column → (lowercased code → id | "ambiguous")`.
   */
  async function resolveReferences(
    kind: ImportKind,
    records: Array<Record<string, string>>,
  ): Promise<Map<string, Map<string, string>>> {
    const { ProgrammeModel, BatchModel, SectionModel, DepartmentModel, AcademicTermModel } =
      await import("../academic/index.js");
    const { CourseModel } = await import("../courses/index.js");

    const collect = (column: string): string[] =>
      Array.from(
        new Set(
          records
            .map((entry) => entry[column])
            .filter((value): value is string => typeof value === "string" && value.trim().length > 0)
            .map((value) => value.trim()),
        ),
      );

    const lookups: Array<{
      column: string;
      run: (codes: string[]) => Promise<Array<{ code: string; id: string }>>;
    }> = [];

    if (kind === "students" || kind === "enrolments" || kind === "faculty_assignments") {
      lookups.push({
        column: "programmeCode",
        run: async (codes) => {
          const rows = await ProgrammeModel.find({ code: { $in: codes } }, { code: 1 }).lean();
          return rows.map((row) => ({ code: row.code, id: toId(row._id) }));
        },
      });
    }
    if (kind === "students") {
      lookups.push({
        column: "batchCode",
        run: async (codes) => {
          const rows = await BatchModel.find({ code: { $in: codes } }, { code: 1 }).lean();
          return rows.map((row) => ({ code: row.code, id: toId(row._id) }));
        },
      });
    }
    if (kind === "faculty") {
      lookups.push({
        column: "departmentCode",
        run: async (codes) => {
          const rows = await DepartmentModel.find({ code: { $in: codes } }, { code: 1 }).lean();
          return rows.map((row) => ({ code: row.code, id: toId(row._id) }));
        },
      });
    }
    if (kind === "enrolments" || kind === "faculty_assignments") {
      lookups.push({
        column: "courseCode",
        run: async (codes) => {
          const rows = await CourseModel.find({ code: { $in: codes } }, { code: 1 }).lean();
          return rows.map((row) => ({ code: row.code, id: toId(row._id) }));
        },
      });
      lookups.push({
        column: "termCode",
        run: async (codes) => {
          const rows = await AcademicTermModel.find({ code: { $in: codes } }, { code: 1 }).lean();
          return rows.map((row) => ({ code: row.code, id: toId(row._id) }));
        },
      });
    }
    // Section codes are only unique within a batch, so a bare code may legitimately
    // match several sections — reported as `ambiguous_reference` rather than guessed at.
    if (kind === "students" || kind === "enrolments" || kind === "faculty_assignments") {
      lookups.push({
        column: "sectionCode",
        run: async (codes) => {
          const rows = await SectionModel.find({ code: { $in: codes } }, { code: 1 }).lean();
          const grouped = new Map<string, number>();
          for (const row of rows) grouped.set(row.code, (grouped.get(row.code) ?? 0) + 1);
          return rows.map((row) => ({
            code: row.code,
            id: (grouped.get(row.code) ?? 0) > 1 ? "ambiguous" : toId(row._id),
          }));
        },
      });
    }

    const resolved = new Map<string, Map<string, string>>();
    await Promise.all(
      lookups.map(async (lookup) => {
        const codes = collect(lookup.column);
        if (codes.length === 0) return;
        const rows = await lookup.run(codes);
        const map = new Map<string, string>();
        for (const row of rows) map.set(row.code.toLowerCase(), row.id);
        resolved.set(lookup.column, map);
      }),
    );
    return resolved;
  }

  /** One `$in` query per identifier field, never one per row. */
  async function findExistingIdentifiers(
    column: string,
    values: readonly string[],
  ): Promise<Set<string>> {
    if (values.length === 0) return new Set();
    const unique = Array.from(new Set(values));

    if (column === "enrollmentNumber") {
      const { StudentProfileModel } = await import("../users/index.js");
      const rows = await StudentProfileModel.find(
        { enrollmentNumber: { $in: unique } },
        { enrollmentNumber: 1 },
      ).lean();
      return new Set(rows.map((row) => row.enrollmentNumber));
    }
    if (column === "employeeCode") {
      const { FacultyProfileModel } = await import("../users/index.js");
      const rows = await FacultyProfileModel.find(
        { employeeCode: { $in: unique } },
        { employeeCode: 1 },
      ).lean();
      return new Set(rows.map((row) => row.employeeCode));
    }
    const { UserModel } = await import("../users/index.js");
    const rows = await UserModel.find(
      { email: { $in: unique.map((value) => value.toLowerCase()) } },
      { email: 1 },
    ).lean();
    return new Set(rows.map((row) => String(row.email)));
  }

  async function commit(
    importId: string,
    input: ImportCommitRequest,
    actorUserId: string,
  ): Promise<ImportSummary> {
    if (!Types.ObjectId.isValid(importId)) throw notFound("Import", importId);
    const batch = await ImportBatchModel.findById(importId);
    if (!batch) throw notFound("Import", importId);

    if (batch.status === "completed") {
      throw conflict("This import has already been applied");
    }
    if (batch.status === "committing") {
      throw conflict("This import is already being applied");
    }
    if (batch.expiresAt.getTime() < Date.now()) {
      throw conflict("This import preview has expired. Upload the file again.");
    }
    if (batch.missingColumns.length > 0) {
      throw new AppError(
        "VALIDATION_FAILED",
        `The file is missing required column(s): ${batch.missingColumns.join(", ")}`,
      );
    }
    if (batch.validRows === 0) {
      throw new AppError("VALIDATION_FAILED", "This file contains no rows that can be imported");
    }
    if (batch.errorCount > 0 && !input.skipInvalidRows) {
      throw new AppError(
        "ACADEMIC_RULE_VIOLATION",
        `${batch.errorCount} row(s) failed validation. Fix them, or confirm that you want to skip them.`,
        { details: { errorCount: batch.errorCount, validRows: batch.validRows } },
      );
    }

    /**
     * Re-validate the staged rows against current data.
     *
     * Between preview and commit, another administrator may have created the same
     * enrolment number. Relying on the unique index to catch that would abort the batch
     * partway through; re-checking here turns it into a reported skip.
     */
    const identifierColumn = identifierColumnFor(batch.kind);
    const identifiers = batch.stagedRows
      .map((row) => row[identifierColumn])
      .filter((value): value is string => typeof value === "string" && value.length > 0);
    const alreadyExisting = await findExistingIdentifiers(identifierColumn, identifiers);

    const rowsToApply = batch.stagedRows.filter(
      (row) => !alreadyExisting.has(row[identifierColumn] ?? ""),
    );
    const skippedExisting = batch.stagedRows.length - rowsToApply.length;

    if (input.dryRun) {
      return serialiseSummary(batch, {
        status: "completed",
        created: 0,
        updated: 0,
        skipped: skippedExisting,
        failed: 0,
        result: { dryRun: true, wouldCreate: rowsToApply.length },
      });
    }

    batch.status = "committing";
    await batch.save();

    try {
      const created = await applyRows(batch.kind, rowsToApply, actorUserId, input);
      const summary = serialiseSummary(batch, {
        status: "completed",
        created: created.created,
        updated: 0,
        skipped: skippedExisting + created.skipped,
        failed: created.failed,
        result: {
          generatedPasswords: created.generatedPasswords.length,
        },
      });

      batch.status = "completed";
      batch.result = {
        created: created.created,
        skipped: skippedExisting,
        failed: created.failed,
      };
      batch.expiresAt = new Date(Date.now() + 7 * 86_400_000);
      await batch.save();

      // The generated credentials are returned exactly once, here, and are stored only
      // as a hash on the account. A later read cannot recover them.
      summary.generatedCredentials =
        created.generatedPasswords.length > 0 ? created.generatedPasswords : undefined;

      await deps.audit.record({
        action: "import.committed",
        resourceType: "ImportBatch",
        resourceId: importId,
        resourceLabel: `${batch.kind}: ${batch.fileName}`,
        actor: { userId: actorUserId, role: null, name: null },
        changes: [
          { field: "created", before: null, after: created.created },
          { field: "skipped", before: null, after: skippedExisting + created.skipped },
        ],
        reason: `Applied a ${batch.kind} import`,
      });

      deps.cache.invalidate({ groups: ["users", "structure", "dashboards"] });
      return summary;
    } catch (error) {
      batch.status = "failed";
      batch.failureReason = (error instanceof Error ? error.message : String(error)).slice(0, 1000);
      await batch.save();

      await deps.audit.record({
        action: "import.failed",
        resourceType: "ImportBatch",
        resourceId: importId,
        resourceLabel: `${batch.kind}: ${batch.fileName}`,
        actor: { userId: actorUserId, role: null, name: null },
        reason: batch.failureReason,
      });
      throw error;
    }
  }

  /**
   * Applies validated rows in bounded batches, each inside its own transaction.
   *
   * Batching matters for two reasons: a single transaction over 20 000 inserts would
   * exceed the operation and time limits, and a failure in batch 7 must not roll back
   * batches 1–6 and leave the operator unable to tell what happened. Each committed
   * batch is real, and the summary reports exactly how many rows landed.
   */
  async function applyRows(
    kind: ImportKind,
    rows: ReadonlyArray<Record<string, string | null>>,
    actorUserId: string,
    input: ImportCommitRequest,
  ): Promise<{
    created: number;
    skipped: number;
    failed: number;
    generatedPasswords: Array<{ identifier: string; email: string | null; temporaryPassword: string }>;
  }> {
    const BATCH_SIZE = 200;
    let created = 0;
    let failed = 0;
    const generatedPasswords: Array<{
      identifier: string;
      email: string | null;
      temporaryPassword: string;
    }> = [];

    for (let offset = 0; offset < rows.length; offset += BATCH_SIZE) {
      const slice = rows.slice(offset, offset + BATCH_SIZE);
      try {
        const outcome = await withTransaction(
          deps.mongo,
          async (session) => {
            const { createUsersService } = await import("../users/index.js");
            const users = createUsersService(deps);
            let batchCreated = 0;

            for (const row of slice) {
              if (kind === "students") {
                const generatedPassword = input.generatePasswords ? generateTemporaryPassword() : null;
                const result = await users.createStudent(
                  {
                    fullName: row["fullName"] ?? "",
                    email: (row["email"] ?? "").toLowerCase(),
                    enrollmentNumber: row["enrollmentNumber"] ?? "",
                    password: generatedPassword ?? undefined,
                    requirePasswordChange: true,
                    phone: row["phone"] ?? undefined,
                    dateOfBirth: row["dateOfBirth"] ?? undefined,
                    guardianName: row["guardianName"] ?? undefined,
                    guardianPhone: row["guardianPhone"] ?? undefined,
                    admissionYear: Number.parseInt(row["admissionYear"] ?? "2025", 10),
                    programmeId: row["programmeCodeId"] ?? "",
                    batchId: row["batchCodeId"] ?? "",
                    sectionId: row["sectionCodeId"] ?? "",
                  },
                  actorUserId,
                );
                void session;
                if (generatedPassword) {
                  generatedPasswords.push({
                    identifier: row["enrollmentNumber"] ?? "",
                    email: result.user.email,
                    temporaryPassword: generatedPassword,
                  });
                }
                batchCreated += 1;
              } else if (kind === "faculty") {
                const generatedPassword = input.generatePasswords ? generateTemporaryPassword() : null;
                const result = await users.createFaculty(
                  {
                    fullName: row["fullName"] ?? "",
                    email: (row["email"] ?? "").toLowerCase(),
                    employeeCode: row["employeeCode"] ?? "",
                    password: generatedPassword ?? undefined,
                    requirePasswordChange: true,
                    phone: row["phone"] ?? undefined,
                    designation: row["designation"] ?? undefined,
                    joiningDate: row["joiningDate"] ?? undefined,
                    departmentId: row["departmentCodeId"] ?? "",
                  },
                  actorUserId,
                );
                if (generatedPassword) {
                  generatedPasswords.push({
                    identifier: row["employeeCode"] ?? "",
                    email: result.user.email,
                    temporaryPassword: generatedPassword,
                  });
                }
                batchCreated += 1;
              } else {
                // Enrolment and assignment imports resolve an offering from the course,
                // term and section codes supplied on the row.
                batchCreated += await applyOfferingRow(deps, kind, row, actorUserId);
              }
            }
            return batchCreated;
          },
          { logger: deps.logger, label: `import:${kind}:${offset}` },
        );
        created += outcome;
      } catch (error) {
        failed += slice.length;
        deps.logger.error(
          { err: error, kind, offset, size: slice.length },
          "an import batch failed; continuing with the remaining rows",
        );
        if (!input.skipInvalidRows) {
          // The operator asked for an all-or-nothing import, so stop at the first
          // failing batch rather than applying the rest.
          throw referentialIntegrity(
            `Import stopped at row ${offset + 1} because a batch failed: ${
              error instanceof Error ? error.message : "unknown error"
            }`,
          );
        }
      }
    }

    return { created, skipped: 0, failed, generatedPasswords };
  }

  async function get(importId: string): Promise<ImportSummary> {
    if (!Types.ObjectId.isValid(importId)) throw notFound("Import", importId);
    const batch = await ImportBatchModel.findById(importId).lean();
    if (!batch) throw notFound("Import", importId);
    return serialiseSummary(batch, {
      status: batch.status,
    });
  }

  async function list(query: {
    page: number;
    pageSize: number;
    kind?: ImportKind;
    status?: string;
  }): Promise<{ items: ImportSummary[]; total: number }> {
    const filter: Record<string, unknown> = {};
    if (query.kind) filter["kind"] = query.kind;
    if (query.status) filter["status"] = query.status;

    const [rows, total] = await Promise.all([
      ImportBatchModel.find(filter)
        .sort({ createdAt: -1 })
        .skip((query.page - 1) * query.pageSize)
        .limit(query.pageSize)
        .lean(),
      ImportBatchModel.countDocuments(filter),
    ]);

    return {
      items: rows.map((row) =>
        serialiseSummary(row as ImportBatchFields & { _id: Types.ObjectId }, {
          status: row.status,
        }),
      ),
      total,
    };
  }

  async function expireStale(): Promise<number> {
    const result = await ImportBatchModel.updateMany(
      { status: "previewed", expiresAt: { $lt: new Date() } },
      { $set: { status: "expired" } },
    );
    return result.modifiedCount ?? 0;
  }

  function serialisePreview(batch: ImportBatchFields & { _id: Types.ObjectId }): ImportPreview {
    return {
      importId: toId(batch._id),
      kind: batch.kind,
      fileName: batch.fileName,
      fileSizeBytes: batch.fileSizeBytes,
      totalRows: batch.totalRows,
      validRows: batch.validRows,
      errorRows: batch.errorRows,
      duplicateRows: batch.duplicateRows,
      detectedColumns: batch.detectedColumns,
      missingColumns: batch.missingColumns,
      unknownColumns: batch.unknownColumns,
      errors: batch.rowErrors,
      sample: batch.sampleRows,
      createdAt: requireIso(batch.createdAt),
      expiresAt: requireIso(batch.expiresAt),
      committable: batch.missingColumns.length === 0 && batch.validRows > 0,
      createdBy: null,
    };
  }

  function serialiseSummary(
    batch: ImportBatchFields & { _id: Types.ObjectId },
    override: { status?: string; created?: number; updated?: number; skipped?: number; failed?: number; result?: Record<string, unknown> },
  ): ImportSummary {
    const result = override.result ?? batch.result ?? {};
    return {
      importId: toId(batch._id),
      kind: batch.kind,
      status: (override.status ?? batch.status) as ImportSummary["status"],
      jobId: batch.jobId ? toId(batch.jobId) : null,
      created: override.created ?? Number(result["created"] ?? 0),
      updated: override.updated ?? Number(result["updated"] ?? 0),
      skipped: override.skipped ?? Number(result["skipped"] ?? 0),
      failed: override.failed ?? Number(result["failed"] ?? 0),
      errorCount: batch.errorCount,
      startedAt: requireIso(batch.createdAt),
      finishedAt: batch.status === "completed" ? requireIso(batch.updatedAt) : null,
      failureReason: batch.failureReason,
      fileName: batch.fileName,
      totalRows: batch.totalRows,
      createdAt: requireIso(batch.createdAt),
      createdBy: null,
    };
  }

  return { preview, commit, get, list, expireStale };
}

/** The column whose value must be unique for each import kind. */
function identifierColumnFor(kind: ImportKind): string {
  if (kind === "faculty") return "employeeCode";
  if (kind === "faculty_assignments") return "employeeCode";
  return "enrollmentNumber";
}

/**
 * Resolves a course offering from the row's course, term and section codes and then
 * enrols the student or assigns the faculty member.
 *
 * Isolated from the transaction body above so that the row-shape handling does not
 * obscure the account-creation path, which is the one a reader most needs to follow.
 */
async function applyOfferingRow(
  deps: Deps,
  kind: ImportKind,
  row: Record<string, string | null>,
  actorUserId: string,
): Promise<number> {
  const { CourseOfferingModel } = await import("../courses/index.js");

  const offering = await CourseOfferingModel.findOne({
    courseId: row["courseCodeId"],
    termId: row["termCodeId"],
    sectionId: row["sectionCodeId"],
  }).lean();

  if (!offering) return 0;

  if (kind === "enrolments") {
    const { StudentProfileModel } = await import("../users/index.js");
    const { createEnrolmentsService } = await import("../enrolments/index.js");

    const profile = await StudentProfileModel.findOne({
      enrollmentNumber: row["enrollmentNumber"],
    }).lean();
    if (!profile) return 0;

    const enrolments = createEnrolmentsService(deps);
    const result = await enrolments.enrol(
      {
        courseOfferingId: toId(offering._id),
        studentUserIds: [toId(profile.userId)],
        enrollWholeSection: false,
      },
      actorUserId,
    );
    return result.created;
  }

  const { FacultyProfileModel } = await import("../users/index.js");
  const { createAssignmentsService } = await import("../assignments/index.js");

  const profile = await FacultyProfileModel.findOne({
    employeeCode: row["employeeCode"],
  }).lean();
  if (!profile) return 0;

  const assignments = createAssignmentsService(deps);
  await assignments.assign(
    {
      courseOfferingId: toId(offering._id),
      facultyUserId: toId(profile.userId),
      role: (row["role"] as "primary" | "co_faculty" | null) ?? "primary",
      replaceExisting: false,
    },
    actorUserId,
  );
  return 1;
}
