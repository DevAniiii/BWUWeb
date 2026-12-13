
export { createAuthRouter } from "./auth.routes.js";
export {
  createAuthService,
  type AuthService,
  type AuthServiceOptions,
  type AuthenticatedSession,
  type LoginInput,
  type RequestContext,
} from "./auth.service.js";

export {
  createSessionMiddleware,
  buildSessionResponse,
  clearSessionCookies,
  setSessionCookies,
  RENEWAL_INTERVAL_MS,
  type SessionMiddleware,
} from "./session.middleware.js";

export {
  createAuthorizationMiddleware,
  assertInstructorScope,
  assertOwnStudentRecord,
  requirePrincipal,
} from "./authorization.middleware.js";

export { createCsrfMiddleware, isCsrfExempt } from "./csrf.middleware.js";
