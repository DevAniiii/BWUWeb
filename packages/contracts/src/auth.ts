import { z } from "zod";

import { accountStatusSchema, userRoleSchema } from "./common/enums.js";
import { objectIdSchema, instantSchema, passwordSchema } from "./common/primitives.js";
import { permissionsSchema } from "./common/permissions.js";


export const loginRequestSchema = z.object({
  identifier: z.string().trim().min(3, "Enter your email or institutional ID").max(254),
  password: z.string().min(1, "Enter your password").max(200),
  rememberMe: z.boolean().default(false),
});
export type LoginRequest = z.infer<typeof loginRequestSchema>;

export const sessionUserSchema = z.object({
  id: objectIdSchema,
  email: z.string().nullable(),
  name: z.string(),
  roles: z.array(userRoleSchema).min(1),
  primaryRole: userRoleSchema,
  permissions: permissionsSchema,
  status: accountStatusSchema,
  mustChangePassword: z.boolean(),
  photoUrl: z.string().nullable(),
  enrollmentNumber: z.string().nullable(),
  employeeCode: z.string().nullable(),
  departmentName: z.string().nullable(),
  programmeName: z.string().nullable(),
  sectionName: z.string().nullable(),
  lastLoginAt: instantSchema.nullable(),
});
export type SessionUserDto = z.infer<typeof sessionUserSchema>;

export const sessionResponseSchema = z.object({
  user: sessionUserSchema,
  csrfToken: z.string(),
  expiresAt: instantSchema,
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

export const revokeSessionsRequestSchema = z.object({
  reason: z.string().trim().min(3).max(300).optional(),
});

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

export const passwordResetStateSchema = z.object({
  requested: z.literal(true),
  expiresAt: instantSchema,
});
