export {
  createAcademicService,
  ACADEMIC_KINDS,
  type AcademicKind,
  type AcademicService,
  type AcademicRecordDto,
  type AcademicCreateInput,
  type AcademicUpdateInput,
  type AcademicListQuery,
  type AcademicListResult,
} from "./academic.service.js";
export { createAcademicRouter } from "./academic.routes.js";
export {
  AcademicTermModel,
  AcademicYearModel,
  BatchModel,
  DepartmentModel,
  ProgrammeModel,
  SectionModel,
} from "./academic.model.js";
export {
  serialiseAcademicTerm,
  serialiseAcademicYear,
  serialiseBatch,
  serialiseDepartment,
  serialiseProgramme,
  serialiseSection,
} from "./academic.serialiser.js";
