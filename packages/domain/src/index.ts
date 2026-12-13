/**
 * @ams/domain — pure academic rules.
 *
 * Everything exported here is deterministic and free of I/O: given the same
 * inputs it returns the same outputs, with no database, clock, cache or network
 * access. That property is what makes the academic rules of this system testable
 * in isolation and impossible to implement differently in two places.
 *
 * It is consumed by the API (attendance and marks services), by the worker
 * (shortage scans, report generation) and by the web client, which uses the same
 * functions for optimistic previews such as "if these students are marked, the
 * class percentage becomes X". A preview that disagrees with the server is worse
 * than no preview, so sharing the implementation is a correctness feature rather
 * than a code-reuse convenience.
 */

export * from "./attendance.js";
export * from "./assessment.js";
export * from "./monitoring.js";
