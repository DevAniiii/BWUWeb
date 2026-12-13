
export { createUsersRouter } from "./users.routes.js";

export {
  createUsersService,
  AccountsModel,
  type UsersService,
  type UsersServiceOptions,
  type UserLookup,
  type PrincipalSnapshot,
  type CreatedAccount,
  type ResetPasswordOutcome,
  type CreateStudentOptions,
  type Paginated,
} from "./users.service.js";

export {
  toAccountDto,
  toSessionUserDto,
  toStudentProfileDto,
  toFacultyProfileDto,
  toAuthSessionDto,
  type SerialisableUser,
  type SerialisablePrincipal,
  type SerialisableStudentProfile,
  type SerialisableFacultyProfile,
} from "./user.serialiser.js";

export { UserModel, type UserDocument } from "./user.model.js";
export {
  StudentProfileModel,
  type StudentProfileFields,
  type StudentProfileDocument,
} from "./student-profile.model.js";
export {
  FacultyProfileModel,
  type FacultyProfileFields,
  type FacultyProfileDocument,
} from "./faculty-profile.model.js";
export {
  PasswordResetTokenModel,
  PASSWORD_RESET_TOKEN_TTL_MINUTES,
  type PasswordResetTokenFields,
} from "./password-reset-token.model.js";
