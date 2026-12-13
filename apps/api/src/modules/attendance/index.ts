/**
 * Attendance module.
 *
 * The router is the only HTTP surface; the two services are exported so the
 * dashboard and report modules can compose them instead of re-implementing an
 * aggregation. The models are exported for index migrations and integration tests.
 */

export { createAttendanceRouter } from "./attendance.routes.js";

export {
  createAttendanceService,
  type AttendanceService,
  type ListSessionsResult,
  type RequestAuditContext,
  type ExportRegisterRange,
} from "./attendance.service.js";

export {
  createAttendanceSummaryService,
  type AttendanceSummaryService,
  type HistoryForStudentInput,
  type SubjectDetailInput,
  type PaginatedResult,
  type OfferingAttendanceBatch,
} from "./attendance-summary.service.js";

export {
  AttendanceSessionModel,
  type AttendanceSessionFields,
  type AttendanceSessionDocument,
  type AttendanceCountsFields,
} from "./attendance-session.model.js";

export {
  AttendanceRecordModel,
  type AttendanceRecordFields,
  type AttendanceRecordDocument,
  type AttendanceStatusValue,
} from "./attendance-record.model.js";
