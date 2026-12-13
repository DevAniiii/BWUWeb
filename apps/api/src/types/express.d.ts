import type { Permission } from "@ams/contracts";

/**
 * Express request augmentation.
 *
 * Validated request data is stored on `req.validated` rather than assigned back
 * onto `req.body` / `req.query`. Two reasons: Express 5 exposes `req.query` as a
 * getter, so assigning to it silently fails, and keeping the parsed value separate
 * makes it obvious in a handler that the typed data is the *validated* data rather
 * than the raw input. A handler that reads `req.body` directly is reading
 * unvalidated user input, and the type system should not help it do so.
 */

export interface AuthenticatedPrincipal {
  readonly userId: string;
  readonly sessionId: string;
  readonly roles: readonly string[];
  readonly primaryRole: string;
  readonly permissions: readonly Permission[];
  readonly tokenVersion: number;
  readonly mustChangePassword: boolean;
  readonly accountStatus: string;
  /** Populated lazily by scope guards that need the student or faculty profile. */
  studentProfileId?: string;
  facultyProfileId?: string;
}

export interface ValidatedPayload {
  body?: unknown;
  query?: unknown;
  params?: unknown;
}

declare global {
  namespace Express {
    interface Request {
      requestId?: string;
      auth?: AuthenticatedPrincipal;
      validated?: ValidatedPayload;
      /** Present when the client supplied an `idempotency-key` header. */
      idempotencyKey?: string;
    }
  }
}

export {};
