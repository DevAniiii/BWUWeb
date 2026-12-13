export {
  createCoursesService,
  resolveEffectiveSchemeForOffering,
  loadActiveFacultyProfile,
  type CoursesService,
  type CourseListResult,
  type OfferingListResult,
  type SchemeResolution,
  type CreateCourseInput,
  type UpdateCourseInput,
} from "./courses.service.js";
export { createCoursesRouter } from "./courses.routes.js";
export { CourseModel } from "./course.model.js";
export { CourseOfferingModel } from "./course-offering.model.js";
export { serialiseCourse, serialiseCourseOffering } from "./courses.serialiser.js";
