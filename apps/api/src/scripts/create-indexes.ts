/**
 * Index creation.
 *
 * Indexes are declared on the schemas, so this script does not restate them — it
 * asks Mongoose to materialise whatever each model declares and reports the result.
 * Declaring them twice would guarantee drift; asking the models keeps a single source
 * of truth.
 *
 * Why this is a separate, explicit step rather than `autoIndex`:
 *
 *  - Building an index on a populated collection is a foreground operation on older
 *    servers and competes for I/O. It belongs in a deployment window, not in a
 *    rolling restart where five replicas would each try it at once.
 *  - `autoIndex` is disabled in production for exactly that reason (see
 *    `infra/mongo.ts`), so a deployment that forgot this step would silently run
 *    without its indexes — the failure mode being a collection scan on the hottest
 *    query in the product.
 *
 * Usage:
 *   pnpm --filter @ams/api db:indexes            # create only what is missing
 *   pnpm --filter @ams/api db:indexes -- --drop  # drop and rebuild (destructive)
 */

import { config as loadDotenv } from "dotenv";

loadDotenv({ path: [".env.local", ".env"], quiet: true });

const { parseEnv } = await import("../config/env.js");
const { connectMongo } = await import("../infra/mongo.js");
const { createLogger } = await import("../infra/logger.js");

const env = parseEnv();
const logger = createLogger(env);

const shouldDrop = process.argv.includes("--drop");

/**
 * Importing a model registers it with Mongoose, which is what makes
 * `syncIndexes`/`createIndexes` able to see it. The list is explicit rather than a
 * dynamic directory scan so that a new model must be added here deliberately — a
 * model that is never loaded is a model whose indexes are never created, and that is
 * worth being forced to notice.
 */
async function loadModels(): Promise<Array<{ name: string; model: import("mongoose").Model<unknown> }>> {
  const [
    users,
    academic,
    courses,
    assignments,
    enrolments,
    attendance,
    assessments,
    audit,
    settings,
    announcements,
    notifications,
    corrections,
    jobs,
    imports,
    timetable,
    occurrences,
  ] = await Promise.all([
    import("../modules/users/index.js"),
    import("../modules/academic/index.js"),
    import("../modules/courses/index.js"),
    import("../modules/assignments/index.js"),
    import("../modules/enrolments/index.js"),
    import("../modules/attendance/index.js"),
    import("../modules/assessments/index.js"),
    import("../modules/audit/audit.model.js"),
    import("../modules/settings/settings.model.js"),
    import("../modules/announcements/index.js").catch(() => null),
    import("../modules/notifications/index.js").catch(() => null),
    import("../modules/corrections/index.js").catch(() => null),
    import("../modules/jobs/index.js").catch(() => null),
    import("../modules/imports/index.js").catch(() => null),
    import("../modules/timetable/timetable.model.js"),
    import("../modules/timetable/class-occurrence.model.js"),
  ]);

  const models: Array<{ name: string; model: import("mongoose").Model<unknown> }> = [];
  const register = (candidate: unknown): void => {
    // A Mongoose model is a *callable* function, not a plain object, so a
    // `typeof === "object"` guard rejects every model and the script silently reports
    // that nothing was registered. Duck-typing on the model API is the correct check.
    if (!candidate || (typeof candidate !== "object" && typeof candidate !== "function")) return;
    const model = candidate as import("mongoose").Model<unknown>;
    if (typeof model.modelName !== "string" || typeof model.createIndexes !== "function") return;
    if (models.some((entry) => entry.model.modelName === model.modelName)) return;
    models.push({ name: model.modelName, model });
  };

  for (const candidate of Object.values(users as Record<string, unknown>)) register(candidate);
  for (const candidate of Object.values(academic as Record<string, unknown>)) register(candidate);
  for (const candidate of Object.values(courses as Record<string, unknown>)) register(candidate);
  register(assignments.FacultyAssignmentModel);
  register(enrolments.EnrolmentModel);
  register(attendance.AttendanceSessionModel);
  register(attendance.AttendanceRecordModel);
  register(assessments.AssessmentDefinitionModel);
  register(assessments.AssessmentResultModel);
  register(assessments.AssessmentRevisionModel);
  for (const candidate of Object.values(audit as Record<string, unknown>)) register(candidate);
  for (const candidate of Object.values(settings as Record<string, unknown>)) register(candidate);
  // Timetable, class occurrences and the academic calendar.
  register(timetable.TimetableEntryModel);
  register(timetable.CalendarEntryModel);
  register(occurrences.ClassOccurrenceModel);
  for (const optional of [announcements, notifications, corrections, jobs, imports]) {
    if (!optional) continue;
    for (const candidate of Object.values(optional as Record<string, unknown>)) register(candidate);
  }

  return models.sort((a, b) => a.name.localeCompare(b.name));
}

async function main(): Promise<void> {
  const mongo = await connectMongo({ env, logger });
  logger.info({ db: mongo.dbName, drop: shouldDrop }, "starting index synchronisation");

  const models = await loadModels();
  if (models.length === 0) {
    logger.error("no models were registered; refusing to report success");
    await mongo.close();
    process.exit(1);
  }

  let created = 0;
  let failed = 0;

  for (const { name, model } of models) {
    try {
      const collection = model.collection.name;
      if (shouldDrop) {
        await model.collection.dropIndexes();
        logger.warn({ model: name, collection }, "dropped all indexes");
      }
      // `createIndexes` is idempotent: an existing index with the same specification
      // is left alone, so this is safe to run on every deploy.
      await model.createIndexes();
      // `Model.createIndexes` resolves void in Mongoose 9, so the index count is read
      // from the collection afterwards rather than from its return value.
      const indexCount = (await model.collection.indexes()).length;
      created += indexCount;
      logger.info({ model: name, collection }, "indexes synchronised");
    } catch (error) {
      failed += 1;
      /**
       * A failure here is serious — it usually means an existing index conflicts with
       * the declared specification (for example a non-unique index where the schema
       * now declares `unique`). It is reported per model and the script exits
       * non-zero, because a deployment that silently ran without a uniqueness
       * guarantee would allow exactly the duplicate records the constraint exists to
       * prevent.
       */
      const driverCode = (error as { code?: number }).code;
      const hint =
        driverCode === 85 || driverCode === 86
          ? "An existing index has the same keys under a different name or options. Inspect " +
            "`db.<collection>.getIndexes()`, or re-run this script with --drop to rebuild " +
            "this collection's indexes (safe: indexes are derived data)."
          : driverCode === 11000
            ? "The collection contains duplicates that prevent a unique index. Resolve the " +
              "duplicate records, then re-run."
            : "See the error above.";
      logger.error(
        { err: error, model: name, collection: model.collection.name, hint },
        "failed to synchronise indexes for this model",
      );
    }
  }

  logger.info({ models: models.length, indexes: created, failed }, "index synchronisation finished");
  await mongo.close();
  if (failed > 0) process.exit(1);
}

main().catch((error: unknown) => {
  logger.fatal({ err: error }, "index synchronisation aborted");
  process.exit(1);
});
