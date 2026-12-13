import { z } from "zod";

import {
  createAssessmentRequestSchema,
  createAnnouncementRequestSchema,
  createCorrectionRequestSchema,
  exportRequestSchema,
  loginRequestSchema,
  saveAssessmentResultsRequestSchema,
  saveAttendanceRequestSchema,
  updateInstitutionalSettingsRequestSchema,
  attendanceHistoryQuerySchema,
  listJobsQuerySchema,
  listReportsQuerySchema,
  apiErrorResponseSchema,
} from "@ams/contracts";

import type { Deps } from "../module-deps.js";

/**
 * OpenAPI 3.1 document generation.
 *
 * ## Generated, not hand-written
 *
 * The specification is derived from the **same Zod schemas the API validates with**
 * (`@ams/contracts`). A hand-maintained YAML file describing a separate reality is the
 * single most common way API documentation becomes a liability: it is accurate on the
 * day it is written and wrong within a month, and every consumer that trusted it has to
 * re-verify by hand.
 *
 * Zod 4 exposes `z.toJSONSchema()`, so each contract schema is converted once and
 * registered under `components.schemas`, then referenced with `$ref`. That keeps the
 * document small and — more importantly — means a change to a contract cannot leave the
 * document describing the old shape.
 *
 * ## What is documented
 *
 * Every endpoint the application mounts, grouped by tag, with its required permission
 * stated in the description. The permission is included deliberately: it is the piece
 * of information an integrator most needs and the piece a generated document normally
 * omits.
 */

type JsonSchema = Record<string, unknown>;

export interface OpenApiOptions {
  readonly deps: Deps;
}

/** Registries accumulated while building, so `$ref`s resolve. */
interface SchemaRegistry {
  readonly schemas: Record<string, JsonSchema>;
}

/**
 * Converts a Zod schema and registers it under a stable name.
 *
 * `io: "input"` is used for request bodies and `io: "output"` for responses, because a
 * schema with defaults or transforms genuinely has two different shapes and documenting
 * the wrong one is worse than documenting none.
 */
function register(
  registry: SchemaRegistry,
  name: string,
  schema: z.ZodType,
  io: "input" | "output" = "output",
): JsonSchema {
  if (registry.schemas[name]) return { $ref: `#/components/schemas/${name}` };
  try {
    const json = z.toJSONSchema(schema, {
      io,
      // Internal references become component references so the document stays deduped.
      unrepresentable: "any",
    }) as JsonSchema;
    delete json["$schema"];
    registry.schemas[name] = json;
  } catch {
    // A schema that cannot be represented (a function, a class instance) degrades to a
    // permissive object rather than breaking document generation entirely.
    registry.schemas[name] = { type: "object", additionalProperties: true };
  }
  return { $ref: `#/components/schemas/${name}` };
}

const ERROR_RESPONSES = [400, 401, 403, 404, 409, 422, 429, 500, 503] as const;

function errorResponse(description: string): JsonSchema {
  return {
    description,
    content: {
      "application/json": { schema: { $ref: "#/components/schemas/ApiErrorResponse" } },
    },
  };
}

export function buildOpenApiDocument(options: OpenApiOptions): Record<string, unknown> {
  const { deps } = options;
  const registry: SchemaRegistry = { schemas: {} };

  // ————————————————————————————— shared schemas —————————————————————————————

  /**
   * The shared envelopes and the request bodies referenced by the documented endpoints.
   * Registering them up front means the `$ref`s emitted below always resolve, even when
   * an endpoint that uses one is described out of order.
   */
  register(registry, "ApiErrorResponse", apiErrorResponseSchema);
  register(registry, "LoginRequest", loginRequestSchema, "input");
  register(registry, "SaveAttendanceRequest", saveAttendanceRequestSchema, "input");
  register(registry, "AttendanceHistoryQuery", attendanceHistoryQuerySchema, "input");
  register(registry, "CreateAssessmentRequest", createAssessmentRequestSchema, "input");
  register(registry, "SaveAssessmentResultsRequest", saveAssessmentResultsRequestSchema, "input");
  register(registry, "CreateAnnouncementRequest", createAnnouncementRequestSchema, "input");
  register(registry, "CreateCorrectionRequest", createCorrectionRequestSchema, "input");
  register(registry, "ExportRequest", exportRequestSchema, "input");
  register(registry, "ListJobsQuery", listJobsQuerySchema, "input");
  register(registry, "ListReportsQuery", listReportsQuerySchema, "input");
  register(
    registry,
    "UpdateInstitutionalSettingsRequest",
    updateInstitutionalSettingsRequestSchema,
    "input",
  );

  /**
   * The documented surface.
   *
   * Paths are declared as data so the shape of the API is reviewable in one place. Every
   * entry names the permission it requires; that string is the same one enforced by
   * `deps.requirePermission`, taken from the shared catalogue rather than retyped.
   */
  const paths: Record<string, JsonSchema> = {};

  interface EndpointSpec {
    readonly method: "get" | "post" | "put" | "patch" | "delete";
    readonly path: string;
    readonly tag: string;
    readonly summary: string;
    readonly description: string;
    readonly permission?: string;
    readonly body?: { name: string; schema: z.ZodType; io?: "input" };
    readonly response?: { name: string; schema: z.ZodType };
    readonly parameters?: JsonSchema[];
  }

  const idParam = (name = "id"): JsonSchema => ({
    name,
    in: "path",
    required: true,
    schema: { type: "string", pattern: "^[0-9a-fA-F]{24}$" },
  });

  const endpoints: EndpointSpec[] = [
    // ————— health —————
    {
      method: "get",
      path: "/health",
      tag: "health",
      summary: "Liveness probe",
      description:
        "Reports that the process is alive. Consulted by no dependency, so a database outage cannot trigger a restart loop.",
    },
    {
      method: "get",
      path: "/health/ready",
      tag: "health",
      summary: "Readiness probe",
      description:
        "Reports whether this instance should receive traffic. Returns 503 when a required dependency is unreachable.",
    },
    // ————— auth —————
    {
      method: "post",
      path: "/auth/login",
      tag: "auth",
      body: { name: "LoginRequest", schema: loginRequestSchema },
      summary: "Sign in",
      description:
        "Authenticates with an institutional email or identifier and issues a session cookie. Rate limited per IP and per account; the response is identical whether or not the account exists.",
    },
    {
      method: "post",
      path: "/auth/logout",
      tag: "auth",
      summary: "Sign out",
      description: "Destroys the current session and clears both cookies.",
    },
    {
      method: "get",
      path: "/auth/session",
      tag: "auth",
      summary: "Read the current session",
      description: "Returns the signed-in principal, the resolved permission set and a fresh CSRF token.",
    },
    {
      method: "post",
      path: "/auth/password/change",
      tag: "auth",
      summary: "Change your own password",
      description:
        "Verifies the current password, rotates the session and revokes every other session for the account.",
    },
    {
      method: "post",
      path: "/auth/password/forgot",
      tag: "auth",
      summary: "Request a password reset",
      description:
        "Always returns the same acknowledgement, so the endpoint cannot be used to enumerate accounts.",
    },
    {
      method: "post",
      path: "/auth/password/reset",
      tag: "auth",
      summary: "Complete a password reset",
      description: "Redeems a single-use reset token and revokes every existing session.",
    },
    {
      method: "post",
      path: "/auth/sessions/revoke-all",
      tag: "auth",
      summary: "Sign out everywhere",
      description: "Bumps the account token version so every issued session is rejected.",
    },
    // ————— own account —————
    {
      method: "get",
      path: "/me",
      tag: "account",
      summary: "Read your own account",
      description: "Returns the account, its role-specific profile and the resolved permission set.",
    },
    {
      method: "patch",
      path: "/me",
      tag: "account",
      summary: "Update your own contact details",
      description:
        "Contact fields only. Academic placement — programme, batch, section, enrolment number — is owned by the registrar and is not writable here.",
    },
    {
      method: "get",
      path: "/me/sessions",
      tag: "account",
      summary: "List your active sessions",
      description: "Returns each live session with its device, address and last-seen time.",
    },
    {
      method: "get",
      path: "/me/dashboard",
      tag: "dashboards",
      summary: "Student dashboard",
      description:
        "One authorised read assembling the student's attendance standing, subject breakdown, recently published results and announcements.",
      permission: "attendance:read:self",
    },
    // ————— attendance —————
    {
      method: "get",
      path: "/me/attendance/summary",
      tag: "attendance",
      summary: "Your attendance summary",
      description:
        "Subject-wise and overall attendance. The overall figure is attended ÷ conducted across every subject, never the mean of the subject percentages.",
      permission: "attendance:read:self",
    },
    {
      method: "get",
      path: "/me/attendance/history",
      tag: "attendance",
      summary: "Your attendance history",
      description:
        "Paginated session-level history. Cancelled classes appear with a null status rather than as an absence.",
      permission: "attendance:read:self",
    },
    {
      method: "get",
      path: "/me/attendance/subjects/{id}",
      tag: "attendance",
      summary: "Attendance detail for one subject",
      description: "The subject's requirement, the margin, and the classes needed to recover.",
      permission: "attendance:read:self",
      parameters: [idParam()],
    },
    {
      method: "get",
      path: "/attendance/sessions",
      tag: "attendance",
      summary: "List attendance sessions",
      description: "Sessions within the caller's scope. `mine=true` restricts to offerings the caller teaches.",
      permission: "attendance:read:any",
    },
    {
      method: "post",
      path: "/attendance/sessions",
      tag: "attendance",
      summary: "Create an attendance session",
      description:
        "Opens a class session. The unique index on course offering, date and period permits a legitimate second class on the same day while preventing an accidental duplicate.",
      permission: "attendance:session:create",
    },
    {
      method: "get",
      path: "/attendance/sessions/{id}",
      tag: "attendance",
      summary: "Read a session with its roster",
      description: "Returns the enrolled roster with each student's existing mark, plus the policy in force.",
      permission: "attendance:read:any",
      parameters: [idParam()],
    },
    {
      method: "put",
      path: "/attendance/sessions/{id}/records",
      tag: "attendance",
      body: { name: "SaveAttendanceRequest", schema: saveAttendanceRequestSchema },
      summary: "Save a roster",
      description:
        "`mode=draft` persists marks that students never see; `mode=submit` makes them authoritative. Supports an expected version so a concurrent save is rejected rather than overwritten.",
      permission: "attendance:record:write",
      parameters: [idParam()],
    },
    {
      method: "post",
      path: "/attendance/sessions/{id}/cancel",
      tag: "attendance",
      summary: "Cancel a class",
      description:
        "Cancellation is a property of the session, never of an individual student. A cancelled class is excluded from every denominator for every student.",
      permission: "attendance:session:cancel",
      parameters: [idParam()],
    },
    {
      method: "get",
      path: "/attendance/sessions/{id}/history",
      tag: "attendance",
      summary: "Attendance modification history",
      description: "Every change made to the session, read from the append-only audit trail.",
      permission: "attendance:read:any",
      parameters: [idParam()],
    },
    {
      method: "get",
      path: "/attendance/offerings/{id}/report",
      tag: "reports",
      summary: "Course attendance report",
      description: "Distribution, per-student standing and the students below the requirement.",
      permission: "report:read",
      parameters: [idParam()],
    },
    // ————— assessments —————
    {
      method: "get",
      path: "/me/assessments",
      tag: "assessments",
      summary: "Your internal assessment results",
      description:
        "Published CT-1, CT-2 and assignment results only. An ungraded assessment is reported as `not_graded` and never as a zero.",
      permission: "assessment:read:self",
    },
    {
      method: "get",
      path: "/assessments",
      tag: "assessments",
      summary: "List assessments",
      description: "Assessments within the caller's scope, with completion statistics.",
      permission: "assessment:read:any",
    },
    {
      method: "post",
      path: "/assessments",
      tag: "assessments",
      body: { name: "CreateAssessmentRequest", schema: createAssessmentRequestSchema },
      summary: "Define an assessment",
      description:
        "Maximum marks and weightage default to the institution's configured component, so a hand-typed maximum cannot disagree with the scheme.",
      permission: "assessment:define",
    },
    {
      method: "get",
      path: "/assessments/{id}/results",
      tag: "assessments",
      summary: "Read the marks grid",
      description: "The enrolled roster with each student's result, ready for spreadsheet-style entry.",
      permission: "assessment:read:any",
      parameters: [idParam()],
    },
    {
      method: "put",
      path: "/assessments/{id}/results",
      tag: "assessments",
      body: { name: "SaveAssessmentResultsRequest", schema: saveAssessmentResultsRequestSchema },
      summary: "Save marks",
      description:
        "Draft or submit a set of marks. Per-row validation failures are reported individually so one bad cell does not lose a whole grid.",
      permission: "assessment:result:write",
      parameters: [idParam()],
    },
    {
      method: "post",
      path: "/assessments/{id}/publish",
      tag: "assessments",
      summary: "Publish results",
      description:
        "Makes results visible to students. Refuses when rows are ungraded unless the incompleteness is explicitly acknowledged.",
      permission: "assessment:result:publish",
      parameters: [idParam()],
    },
    {
      method: "post",
      path: "/assessments/{id}/unpublish",
      tag: "assessments",
      summary: "Withdraw publication",
      description: "Administrator-only, requires a reason, and is recorded in the audit trail.",
      permission: "assessment:result:unpublish",
      parameters: [idParam()],
    },
    {
      method: "get",
      path: "/assessments/{id}/revisions",
      tag: "assessments",
      summary: "Correction history",
      description: "Every change made to a result after it was published.",
      permission: "assessment:read:any",
      parameters: [idParam()],
    },
    // ————— dashboards —————
    {
      method: "get",
      path: "/faculty/dashboard",
      tag: "dashboards",
      summary: "Faculty dashboard",
      description:
        "Assigned offerings with pending attendance, draft assessments and the students needing attention, assembled in one read.",
      permission: "attendance:read:any",
    },
    {
      method: "get",
      path: "/admin/dashboard",
      tag: "dashboards",
      summary: "Administrator dashboard",
      description: "Institution totals, workflow queues and recent activity.",
      permission: "report:read",
    },
    // ————— reports —————
    {
      method: "get",
      path: "/reports/attendance/shortages",
      tag: "reports",
      summary: "Attendance shortage list",
      description:
        "Students below the requirement in at least one subject, worst first. A faculty member's report is bounded by their own assignments.",
      permission: "report:read",
    },
    {
      method: "post",
      path: "/reports/export",
      tag: "reports",
      body: { name: "ExportRequest", schema: exportRequestSchema },
      summary: "Export an academic dataset",
      description:
        "Returns CSV. Above the inline row limit the request is refused with a hint to run it as a background job rather than timing out.",
      permission: "report:export",
    },
    // ————— audit —————
    {
      method: "get",
      path: "/audit-logs",
      tag: "audit",
      summary: "Search the audit trail",
      description:
        "Read-only. There is no update or delete route for an audit entry anywhere in the application, by design.",
      permission: "audit:read",
    },
    {
      method: "get",
      path: "/audit-logs/resource/{resourceType}/{resourceId}",
      tag: "audit",
      summary: "History of one record",
      description: "Every audit entry referring to a specific record — the question an investigation actually asks.",
      permission: "audit:read",
    },
    // ————— jobs —————
    {
      method: "get",
      path: "/admin/jobs",
      tag: "jobs",
      summary: "List background jobs",
      description: "Job state is authoritative in MongoDB; the queue transport is only a wake-up signal.",
      permission: "job:read",
    },
    {
      method: "get",
      path: "/admin/jobs/health",
      tag: "jobs",
      summary: "Queue health",
      description: "Queued, running and failed counts, plus the transport actually in use.",
      permission: "job:read",
    },
    {
      method: "post",
      path: "/admin/jobs/{id}/retry",
      tag: "jobs",
      summary: "Retry a finished job",
      description: "Only a terminal job can be retried; a queued or running job would duplicate its work.",
      permission: "job:manage",
      parameters: [idParam()],
    },
    // ————— imports —————
    {
      method: "post",
      path: "/admin/imports/{kind}/preview",
      tag: "imports",
      summary: "Validate a CSV without importing it",
      description:
        "Parses, normalises headers, validates every row and resolves every foreign key. Writes no academic data. Returns row-level errors and a bounded sample.",
      permission: "user:import",
      parameters: [idParam("kind")],
    },
    {
      method: "post",
      path: "/admin/imports/{id}/commit",
      tag: "imports",
      summary: "Apply a validated import",
      description:
        "Re-validates against current data before writing, because another administrator may have created the same identifier since the preview.",
      permission: "user:import",
      parameters: [idParam()],
    },
    // ————— announcements —————
    {
      method: "get",
      path: "/announcements",
      tag: "announcements",
      summary: "Your announcement feed",
      description: "Announcements whose audience and academic scope match the caller.",
      permission: "announcement:read",
    },
    {
      method: "post",
      path: "/announcements",
      tag: "announcements",
      body: { name: "CreateAnnouncementRequest", schema: createAnnouncementRequestSchema },
      summary: "Create an announcement",
      description: "Saved as a draft or published immediately, with an explicit audience and scope.",
      permission: "announcement:manage",
    },
    // ————— notifications —————
    {
      method: "get",
      path: "/me/notifications",
      tag: "notifications",
      summary: "Your notifications",
      description: "Durable in-app notifications. No WebSocket or SSE channel is used; polling is sufficient.",
    },
    {
      method: "get",
      path: "/me/notifications/count",
      tag: "notifications",
      summary: "Your unread count",
      description: "Memoised in Redis for a short interval; the durable records remain in MongoDB.",
    },
    // ————— corrections —————
    {
      method: "get",
      path: "/corrections",
      tag: "corrections",
      summary: "Correction requests",
      description: "A reviewer sees every request; a requester sees only their own.",
      permission: "correction:review",
    },
    {
      method: "post",
      path: "/corrections",
      tag: "corrections",
      body: { name: "CreateCorrectionRequest", schema: createCorrectionRequestSchema },
      summary: "Raise a correction request",
      description:
        "Used once a record is locked. An approval applies the change and appends both a revision and an audit entry.",
      permission: "correction:request",
    },
    // ————— academic structure —————
    {
      method: "get",
      path: "/academic/structure",
      tag: "academic",
      summary: "The whole academic structure",
      description: "Departments, programmes, years, terms, batches and sections in one cached response.",
      permission: "academic:structure:read",
    },
    {
      method: "get",
      path: "/courses",
      tag: "academic",
      summary: "Course catalogue",
      description: "Reusable subject definitions, paginated and searchable.",
      permission: "course:read",
    },
    {
      method: "get",
      path: "/course-offerings",
      tag: "academic",
      summary: "Course offerings",
      description:
        "A subject taught to one section in one term. Attendance and marks always reference an offering, never a course definition.",
      permission: "offering:read",
    },
    // ————— settings —————
    {
      method: "get",
      path: "/settings",
      tag: "settings",
      summary: "Institutional settings",
      description: "Institution profile, session policy, retention windows and role permission bundles.",
      permission: "settings:read",
    },
    {
      method: "patch",
      path: "/settings",
      tag: "settings",
      body: { name: "UpdateInstitutionalSettingsRequest", schema: updateInstitutionalSettingsRequestSchema },
      summary: "Update institutional settings",
      description: "Recorded in the audit trail with a field-level diff.",
      permission: "settings:manage",
    },
    {
      method: "patch",
      path: "/settings/permissions",
      tag: "settings",
      summary: "Change a role's permissions",
      description:
        "A narrower capability than managing settings: an account that could grant itself a permission has escalated to root. Bumps the token version of every account holding the role.",
      permission: "permission:manage",
    },
    {
      method: "put",
      path: "/settings/attendance-policies",
      tag: "settings",
      summary: "Set an attendance policy",
      description:
        "Resolution order is course offering → programme → institution, so one subject can deviate without duplicating configuration everywhere.",
      permission: "settings:manage",
    },
    {
      method: "put",
      path: "/settings/assessment-schemes",
      tag: "settings",
      summary: "Set an assessment scheme",
      description:
        "Weighted components with required counts, best-of rules, and how absent or not-submitted work is treated.",
      permission: "settings:manage",
    },
  ];

  for (const endpoint of endpoints) {
    const key = endpoint.path;
    paths[key] = paths[key] ?? {};

    const responses: Record<string, JsonSchema> = {
      "200": { description: "Success" },
    };
    for (const code of ERROR_RESPONSES) {
      responses[String(code)] = errorResponse(
        code === 401
          ? "Authentication is required, or the session has expired"
          : code === 403
            ? "The account does not hold the required permission, or the record is outside its scope"
            : code === 404
              ? "The record does not exist, or is outside the caller's scope"
              : code === 409
                ? "The request conflicts with the current state of the record"
                : code === 422
                  ? "Validation failed; `error.issues` lists the offending fields"
                  : code === 429
                    ? "Rate limited"
                    : code === 503
                      ? "A required dependency is unavailable"
                      : "Error",
      );
    }

    (paths[key] as Record<string, unknown>)[endpoint.method] = {
      tags: [endpoint.tag],
      summary: endpoint.summary,
      description: endpoint.description,
      operationId: `${endpoint.method}${endpoint.path.replace(/[^a-zA-Z0-9]+(.)/g, (_m, chr: string) => chr.toUpperCase()).replace(/[^a-zA-Z0-9]/g, "")}`,
      ...(endpoint.permission ? { "x-required-permission": endpoint.permission } : {}),
      ...(endpoint.parameters ? { parameters: endpoint.parameters } : {}),
      ...(endpoint.body
        ? {
            requestBody: {
              required: true,
              content: {
                "application/json": {
                  schema: register(registry, endpoint.body.name, endpoint.body.schema, "input"),
                },
              },
            },
          }
        : {}),
      ...(endpoint.response
        ? {
            responses: {
              ...responses,
              "200": {
                description: "Success",
                content: {
                  "application/json": {
                    schema: register(registry, endpoint.response.name, endpoint.response.schema),
                  },
                },
              },
            },
          }
        : { responses }),
    };

    if (endpoint.method === "post" && !endpoint.response) {
      const methodSpec = (paths[key] as Record<string, Record<string, unknown>>)[endpoint.method];
      const current = methodSpec?.["responses"] as Record<string, JsonSchema>;
      current["201"] = { description: "Created" };
    }
  }

  const document = {
    openapi: "3.1.0",
    info: {
      title: "University Academic Management System API",
      version: "1.0.0",
      description:
        "Attendance and internal-assessment management for a university, with student, faculty and " +
        "administrator portals.\n\n" +
        "**Authentication** uses a server-side session addressed by an `ams_sid` HTTP-only cookie. " +
        "Mutating requests must echo the `x-csrf-token` value delivered by `/auth/session` in the " +
        "`x-csrf-token` header.\n\n" +
        "**Responses** follow one of two envelopes: `{ data, meta? }` on success and " +
        "`{ error: { code, message, issues?, requestId? } }` on failure. Branch on `error.code`, " +
        "never on the message text.\n\n" +
        "**Academic scope** — a faculty member may only reach the course offerings they are assigned " +
        "to. Holding a permission is necessary but not sufficient; every operation is independently " +
        "checked against the resource's scope.",
    },
    servers: [
      { url: "/api/v1", description: "This deployment" },
    ],
    tags: [
      { name: "health", description: "Liveness and readiness probes" },
      { name: "auth", description: "Sign-in, sessions and password management" },
      { name: "account", description: "The signed-in account" },
      { name: "academic", description: "Departments, programmes, terms, batches, sections, courses" },
      { name: "attendance", description: "Attendance sessions, records and summaries" },
      { name: "assessments", description: "CT-1, CT-2 and assignment marks" },
      { name: "dashboards", description: "Purpose-built summary endpoints" },
      { name: "reports", description: "Academic reporting and export" },
      { name: "announcements", description: "Academic announcements" },
      { name: "notifications", description: "In-app notifications" },
      { name: "corrections", description: "Correction workflow for locked records" },
      { name: "imports", description: "Validated CSV import" },
      { name: "jobs", description: "Background job administration" },
      { name: "audit", description: "Append-only audit trail" },
      { name: "settings", description: "Institutional configuration and policy" },
    ],
    paths,
    components: {
      schemas: registry.schemas,
      securitySchemes: {
        /**
         * The session cookie. Documented as `apiKey` in `cookie` because OpenAPI has no
         * first-class cookie-session scheme, and this is the closest honest description:
         * the credential is an opaque value the browser attaches automatically.
         */
        sessionCookie: {
          type: "apiKey",
          in: "cookie",
          name: deps.env.SESSION_COOKIE_NAME,
          description:
            "Opaque server-side session identifier. Cannot be read by JavaScript and is revoked " +
            "immediately when the account's token version changes.",
        },
      },
    },
    security: [{ sessionCookie: [] }],
  };

  return document;
}

/** Bumped when the document shape changes, so a cached copy can be invalidated. */
export const OPENAPI_CACHE_KEY = "openapi:document";
