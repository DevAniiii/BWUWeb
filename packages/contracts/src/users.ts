import { z } from "zod";

import {
  accountStatusSchema,
  recordStatusSchema,
  userRoleSchema,
} from "./common/enums.js";
import {
  calendarDateSchema,
  emailSchema,
  instantSchema,
  listQuerySchema,
  nameSchema,
  objectIdSchema,
  passwordSchema,
  phoneSchema,
  shortTextSchema,
} from "./common/primitives.js";
import { namedRefOptionalSchema, timestampsSchema, userRefSchema } from "./common/dto.js";
import { permissionOverridesSchema, permissionsSchema } from "./common/permissions.js";


export const studentProfileDtoSchema = z.object({
  id: objectIdSchema,
  enrollmentNumber: z.string(),
  fullName: z.string(),
  email: z.string().nullable(),
  phone: z.string().nullable(),
  dateOfBirth: calendarDateSchema.nullable(),
  guardianName: z.string().nullable(),
  guardianPhone: z.string().nullable(),
  photoUrl: z.string().nullable(),
  admissionYear: z.number().int().min(1900).max(2200).nullable(),
  programme: namedRefOptionalSchema,
  batch: namedRefOptionalSchema,
  section: namedRefOptionalSchema,
  status: z.enum(["active", "graduated", "withdrawn", "archived"]),
  timestamps: timestampsSchema,
});
export type StudentProfileDto = z.infer<typeof studentProfileDtoSchema>;

export const facultyProfileDtoSchema = z.object({
  id: objectIdSchema,
  employeeCode: z.string(),
  fullName: z.string(),
  email: z.string().nullable(),
  phone: z.string().nullable(),
  designation: z.string().nullable(),
  joiningDate: calendarDateSchema.nullable(),
  photoUrl: z.string().nullable(),
  department: namedRefOptionalSchema,
  status: recordStatusSchema,
  timestamps: timestampsSchema,
});
export type FacultyProfileDto = z.infer<typeof facultyProfileDtoSchema>;

export const accountDtoSchema = z.object({
  id: objectIdSchema,
  email: z.string().nullable(),
  name: z.string(),
  roles: z.array(userRoleSchema).min(1),
  permissions: permissionsSchema,
  permissionOverrides: permissionOverridesSchema,
  status: accountStatusSchema,
  mustChangePassword: z.boolean(),
  lastLoginAt: instantSchema.nullable(),
  failedLoginAttempts: z.number().int().min(0),
  lockedUntil: instantSchema.nullable(),
  createdAt: instantSchema,
  updatedAt: instantSchema,
  student: studentProfileDtoSchema.nullable(),
  faculty: facultyProfileDtoSchema.nullable(),
});
export type AccountDto = z.infer<typeof accountDtoSchema>;


export const createStudentRequestSchema = z.object({
  fullName: nameSchema,
  email: emailSchema,
  enrollmentNumber: shortTextSchema,
  password: passwordSchema.optional(),
  requirePasswordChange: z.boolean().default(true),
  phone: phoneSchema.optional(),
  dateOfBirth: calendarDateSchema.optional(),
  guardianName: z.string().trim().max(120).optional(),
  guardianPhone: phoneSchema.optional(),
  admissionYear: z.coerce.number().int().min(1900).max(2200),
  programmeId: objectIdSchema,
  batchId: objectIdSchema,
  sectionId: objectIdSchema,
});
export type CreateStudentRequest = z.infer<typeof createStudentRequestSchema>;

export const updateStudentRequestSchema = z
  .object({
    fullName: nameSchema.optional(),
    email: emailSchema.optional(),
    phone: phoneSchema.nullable().optional(),
    dateOfBirth: calendarDateSchema.nullable().optional(),
    guardianName: z.string().trim().max(120).nullable().optional(),
    guardianPhone: phoneSchema.nullable().optional(),
    photoUrl: z.string().url().max(2048).nullable().optional(),
    sectionId: objectIdSchema.optional(),
    status: z.enum(["active", "graduated", "withdrawn", "archived"]).optional(),
  })
  .refine((value) => Object.keys(value).length > 0, { message: "No changes supplied" });
export type UpdateStudentRequest = z.infer<typeof updateStudentRequestSchema>;

export const createFacultyRequestSchema = z.object({
  fullName: nameSchema,
  email: emailSchema,
  employeeCode: shortTextSchema,
  password: passwordSchema.optional(),
  requirePasswordChange: z.boolean().default(true),
  phone: phoneSchema.optional(),
  designation: z.string().trim().max(80).optional(),
  joiningDate: calendarDateSchema.optional(),
  departmentId: objectIdSchema,
});
export type CreateFacultyRequest = z.infer<typeof createFacultyRequestSchema>;

export const updateFacultyRequestSchema = z
  .object({
    fullName: nameSchema.optional(),
    email: emailSchema.optional(),
    phone: phoneSchema.nullable().optional(),
    designation: z.string().trim().max(80).nullable().optional(),
    joiningDate: calendarDateSchema.nullable().optional(),
    photoUrl: z.string().url().max(2048).nullable().optional(),
    departmentId: objectIdSchema.optional(),
    status: recordStatusSchema.optional(),
  })
  .refine((value) => Object.keys(value).length > 0, { message: "No changes supplied" });
export type UpdateFacultyRequest = z.infer<typeof updateFacultyRequestSchema>;

export const updateAccountStatusRequestSchema = z
  .object({
    status: accountStatusSchema,
    reason: z.string().trim().min(3).max(300).optional(),
  })
  .refine((value) => value.status === "active" || (value.reason?.length ?? 0) >= 3, {
    message: "A reason is required when suspending or locking an account",
    path: ["reason"],
  });
export type UpdateAccountStatusRequest = z.infer<typeof updateAccountStatusRequestSchema>;

export const updateAccountPermissionsRequestSchema = permissionOverridesSchema;
export type UpdateAccountPermissionsRequest = z.infer<typeof updateAccountPermissionsRequestSchema>;

export const resetAccountPasswordRequestSchema = z.object({
  newPassword: passwordSchema.optional(),
  requirePasswordChange: z.boolean().default(true),
});


export const STUDENT_SORT_FIELDS = [
  "createdAt",
  "updatedAt",
  "fullName",
  "enrollmentNumber",
  "admissionYear",
] as const;

export const FACULTY_SORT_FIELDS = [
  "createdAt",
  "updatedAt",
  "fullName",
  "employeeCode",
  "designation",
] as const;

export const listStudentsQuerySchema = listQuerySchema.extend({
  sortBy: z.enum(STUDENT_SORT_FIELDS).default("createdAt"),
  programmeId: objectIdSchema.optional(),
  batchId: objectIdSchema.optional(),
  sectionId: objectIdSchema.optional(),
  status: z.enum(["active", "graduated", "withdrawn", "archived"]).optional(),
  accountStatus: accountStatusSchema.optional(),
});
export type ListStudentsQuery = z.infer<typeof listStudentsQuerySchema>;

export const listFacultyQuerySchema = listQuerySchema.extend({
  sortBy: z.enum(FACULTY_SORT_FIELDS).default("createdAt"),
  departmentId: objectIdSchema.optional(),
  status: recordStatusSchema.optional(),
  accountStatus: accountStatusSchema.optional(),
});
export type ListFacultyQuery = z.infer<typeof listFacultyQuerySchema>;

export const listAccountsQuerySchema = listQuerySchema.extend({
  role: userRoleSchema.optional(),
  status: accountStatusSchema.optional(),
});
export type ListAccountsQuery = z.infer<typeof listAccountsQuerySchema>;

export const updateOwnProfileRequestSchema = z
  .object({
    phone: phoneSchema.nullable().optional(),
    guardianName: z.string().trim().max(120).nullable().optional(),
    guardianPhone: phoneSchema.nullable().optional(),
    photoUrl: z.string().url().max(2048).nullable().optional(),
  })
  .refine((value) => Object.keys(value).length > 0, { message: "No changes supplied" });
export type UpdateOwnProfileRequest = z.infer<typeof updateOwnProfileRequestSchema>;

export const changeEmailRequestSchema = z.object({
  email: emailSchema,
  currentPassword: z.string().min(1).max(200),
});
export type ChangeEmailRequest = z.infer<typeof changeEmailRequestSchema>;

export const teachingAssignmentSummarySchema = z.object({
  courseOfferingId: objectIdSchema,
  courseCode: z.string(),
  courseTitle: z.string(),
  sectionName: z.string(),
  termName: z.string(),
  role: z.string(),
  enrolledStudents: z.number().int().min(0),
});
export type TeachingAssignmentSummary = z.infer<typeof teachingAssignmentSummarySchema>;

export { userRefSchema };
