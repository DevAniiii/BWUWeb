import type { Permission } from "@ams/contracts";


export interface AuthenticatedPrincipal {
  readonly userId: string;
  readonly sessionId: string;
  readonly roles: readonly string[];
  readonly primaryRole: string;
  readonly permissions: readonly Permission[];
  readonly tokenVersion: number;
  readonly mustChangePassword: boolean;
  readonly accountStatus: string;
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
      idempotencyKey?: string;
    }
  }
}

export {};
