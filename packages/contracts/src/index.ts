/**
 * @ams/contracts — the single source of truth for everything that crosses the
 * network boundary between the web client, the API and the worker.
 *
 * Why this package exists
 * -----------------------
 * When request shapes are declared twice — once as a Zod schema in Express and
 * once as a TypeScript interface in the Next.js app — they drift. A rename lands
 * in one place and the mismatch is discovered in production. Sharing the schema
 * makes the wire format type-checked at both ends, and it means validation rules
 * cannot be relaxed on the client or tightened only on the server.
 *
 * What it deliberately does NOT contain: Mongoose models, database column names,
 * cache keys, session storage layout, or any secret. Those are server-side
 * implementation details; the client sees DTOs and permission strings only.
 */

export * from "./common/enums.js";
export * from "./common/primitives.js";
export * from "./common/api.js";
export * from "./common/dto.js";
export * from "./common/permissions.js";

export * from "./auth.js";
export * from "./users.js";
export * from "./academic.js";
export * from "./courses.js";
export * from "./settings.js";
export * from "./attendance.js";
export * from "./assessments.js";
export * from "./announcements.js";
export * from "./notifications.js";
export * from "./corrections.js";
export * from "./audit.js";
export * from "./dashboard.js";
export * from "./reports.js";
export * from "./imports.js";
export * from "./jobs.js";
export * from "./timetable.js";
