import { z } from "zod";

import { accountStatusSchema, userRoleSchema } from "./common/enums.js";
import { objectIdSchema, instantSchema, passwordSchema } from "./common/primitives.js";
import { permissionsSchema } from "./common/permissions.js";

/**
 * Authentication contracts.
 *
 * Architecture: server-side sessions stored in Redis, addressed by an opaque
 * HTTP-only cookie. No token is ever readable by JavaScript, which removes the
 * entire class of XSS-token-theft attacks that bearer-token SPAs are exposed to.
 * Mutations are additionally protected by a double-submit CSRF token, because a
 * cookie-authenticated API is reachable from a cross-site form post.
 *
 * Trade-off accepted: every authenticated request performs one Redis round trip.
 * That is measured in tenths of a millisecond on the same network and buys
 * instant, server-controlled revocation — which a stateless JWT cannot offer
 * without reintroducing the same lookup. See docs/architecture/authentication.md.
 */

/**
 * Sign-in accepts either an institutional email address or an institutional
 * identifier (enrolment number / employee code). Supporting both avoids forcing
 * students to remember which of the two the portal expects.
 */
export const loginRequestSchema = z.object({
  identifier: z.string().trim().min(3, "Enter your email or institutional ID").max(254),
  password: z.string().min(1, "Enter your password").max(200),
  /** Optional, only present when the client offers an explicit "remember me". */
  rememberMe: z.boolean().default(false),
});
export type LoginRequest = z.infer<typeof loginRequestSchema>;

/**
 * The authenticated principal as the client sees it.
 *
 * `permissions` is the *resolved* set (role bundle + institutional overrides +
 * account-level grants and revocations), so the client never re-derives
 * authorisation logic. It drives rendering only; the API re-checks every request.
 */
export const sessionUserSchema = z.object({
  id: objectIdSchema,
  email: z.string().nullable(),
  name: z.string(),
  roles: z.array(userRoleSchema).min(1),
  /** The role whose portal the account lands in; the highest-privilege role. */
  primaryRole: userRoleSchema,
  permissions: permissionsSchema,
  status: accountStatusSchema,
  mustChangePassword: z.boolean(),
  photoUrl: z.string().nullable(),
  /** Present for students; drives the "current term" context in the UI. */
  enrollmentNumber: z.string().nullable(),
  /** Present for faculty. */
  employeeCode: z.string().nullable(),
  departmentName: z.string().nullable(),
  programmeName: z.string().nullable(),
  sectionName: z.string().nullable(),
  lastLoginAt: instantSchema.nullable(),
});
export type SessionUserDto = z.infer<typeof sessionUserSchema>;

export const sessionResponseSchema = z.object({
  user: sessionUserSchema,
  /**
   * CSRF token for the double-submit check. It is deliberately readable by
   * JavaScript and sent back in `x-csrf-token`; a cross-origin attacker can
   * cause the cookie to be sent but cannot read it to populate the header.
   */
  csrfToken: z.string(),
  /** Absolute expiry of the session, so the client can warn before it lapses. */
  expiresAt: instantSchema,
  /** True when the session was served without Redis (degraded read-only mode). */
  degraded: z.boolean(),
});
export type SessionResponse = z.infer<typeof sessionResponseSchema>;

export const changePasswordRequestSchema = z
  .object({
    currentPassword: z.string().min(1, "Enter your current password").max(200),
    newPassword: passwordSchema,
  })
  .refine((value) => value.currentPassword !== value.newPassword, {
    message: "Choose a password you have not used before",
    path: ["newPassword"],
  });
export type ChangePasswordRequest = z.infer<typeof changePasswordRequestSchema>;

/**
 * Password reset request. The endpoint always responds `202 Accepted` with an
 * identical body whether or not the address exists, so the API cannot be used to
 * enumerate institutional accounts.
 */
export const forgotPasswordRequestSchema = z.object({
  email: z.email().trim().toLowerCase().max(254),
});
export type ForgotPasswordRequest = z.infer<typeof forgotPasswordRequestSchema>;

export const resetPasswordRequestSchema = z.object({
  token: z.string().min(20).max(512),
  newPassword: passwordSchema,
});
export type ResetPasswordRequest = z.infer<typeof resetPasswordRequestSchema>;

export const passwordResetAcceptedSchema = z.object({
  accepted: z.literal(true),
  message: z.string(),
});

/** Revocation of every session for an account, used after privilege changes. */
export const revokeSessionsRequestSchema = z.object({
  reason: z.string().trim().min(3).max(300).optional(),
});

/** A live session for the signed-in account, as listed on the security page. */
export const authSessionDtoSchema = z.object({
  id: objectIdSchema,
  createdAt: instantSchema,
  lastSeenAt: instantSchema,
  expiresAt: instantSchema,
  ipAddress: z.string().nullable(),
  userAgent: z.string().nullable(),
  current: z.boolean(),
});
export type AuthSessionDto = z.infer<typeof authSessionDtoSchema>;

export const loginResponseSchema = sessionResponseSchema;
export type LoginResponse = z.infer<typeof loginResponseSchema>;

export const logoutResponseSchema = z.object({ success: z.literal(true) });

/** Password-reset token record, never exposed verbatim over the API. */
export const passwordResetStateSchema = z.object({
  requested: z.literal(true),
  expiresAt: instantSchema,
});
