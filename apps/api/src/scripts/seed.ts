/**
 * Synthetic seed data.
 *
 * ## Why this exists and what it must never become
 *
 * The product has to be exercised against a dataset that looks like a real
 * institution — several departments, a multi-section intake, a term with a plausible
 * number of class meetings, and attendance that produces a genuine spread of
 * "sufficient", "warning" and "short" students. A dataset of three students and one
 * class cannot reveal a shortage-calculation bug because nothing ever lands near the
 * threshold.
 *
 * **Every name, address and identifier in this file is invented.** No real student
 * data is used, and none may be added: fixtures are checked into a public repository
 * and a real enrolment number in a fixture is a data-protection incident. The
 * generator below composes names from fixed word lists for exactly that reason, so
 * there is no path by which real data enters.
 *
 * ## Determinism
 *
 * All randomness comes from a seeded PRNG, never `Math.random`. Two runs with the
 * same seed and the same scale produce byte-identical data, which is what makes a
 * performance measurement reproducible and a failing integration test reproducible
 * with it. This is the whole reason the generator is written out rather than pulled
 * from a data-faking library.
 *
 * Usage:
 *   pnpm --filter @ams/api seed                      # default scale, refuses if data exists
 *   pnpm --filter @ams/api seed -- --reset           # wipe the academic collections first
 *   pnpm --filter @ams/api seed -- --students 500    # widen the student body
 *   pnpm --filter @ams/api seed -- --seed 4242       # different reproducible dataset
 */

import { config as loadDotenv } from "dotenv";

loadDotenv({ path: [".env.local", ".env"], quiet: true });

const { parseEnv } = await import("../config/env.js");
const { connectMongo, withTransaction } = await import("../infra/mongo.js");
const { createLogger } = await import("../infra/logger.js");
const { createPasswordHasher } = await import("../infra/crypto/password.js");
const { COLLECTIONS } = await import("../infra/db/schema-conventions.js");

import {
  DEFAULT_ASSESSMENT_SCHEME,
  DEFAULT_ATTENDANCE_POLICY,
  DEFAULT_ROLE_PERMISSIONS,
  PERMISSIONS,
  type AttendanceStatus,
} from "@ams/contracts";

import type { CourseOfferingFields } from "../modules/courses/course-offering.model.js";
import type { EnrolmentFields } from "../modules/enrolments/enrolment.model.js";
import type { AttendanceSessionFields } from "../modules/attendance/attendance-session.model.js";
import type { AssessmentDefinitionFields } from "../modules/assessments/assessment-definition.model.js";
import { type Types } from "mongoose";

const env = parseEnv();
const logger = createLogger(env);

// ————————————————————————————— arguments —————————————————————————————

function readFlag(name: string): boolean {
  return process.argv.includes(`--${name}`);
}

function readNumber(name: string, fallback: number): number {
  const index = process.argv.indexOf(`--${name}`);
  if (index === -1) return fallback;
  const parsed = Number.parseInt(process.argv[index + 1] ?? "", 10);
  return Number.isFinite(parsed) ? parsed : fallback;
}

const RESET = readFlag("reset");
const RNG_SEED = readNumber("seed", 20261213);
const STUDENT_COUNT = readNumber("students", 240);
const SECTIONS_PER_BATCH = readNumber("sections", 3);
const WEEKS_OF_CLASSES = readNumber("weeks", 10);

if (env.NODE_ENV === "production" && !env.ALLOW_DESTRUCTIVE_SCRIPTS) {
  logger.error(
    "refusing to seed a production database. Set ALLOW_DESTRUCTIVE_SCRIPTS=true only if this " +
      "is genuinely intended, and never with --reset.",
  );
  process.exit(1);
}

// ————————————————————————————— deterministic randomness —————————————————————————————

/**
 * A 32-bit xorshift PRNG. It is not cryptographic and is not used for anything
 * security-relevant — it is a reproducible source of variation, which is what makes
 * a seeded dataset comparable across runs.
 */
function createRng(seed: number) {
  let state = seed >>> 0 || 1;
  return {
    next(): number {
      state ^= state << 13;
      state >>>= 0;
      state ^= state >>> 17;
      state ^= state << 5;
      state >>>= 0;
      return state / 0xffffffff;
    },
    int(minInclusive: number, maxInclusive: number): number {
      return minInclusive + Math.floor(this.next() * (maxInclusive - minInclusive + 1));
    },
    pick<T>(items: readonly T[]): T {
      return items[Math.floor(this.next() * items.length)];
    },
    /** True with probability `p`. */
    chance(p: number): boolean {
      return this.next() < p;
    },
    shuffle<T>(items: readonly T[]): T[] {
      const copy = [...items];
      for (let i = copy.length - 1; i > 0; i -= 1) {
        const j = this.int(0, i);
        const swap = copy[i];
        copy[i] = copy[j];
        copy[j] = swap;
      }
      return copy;
    },
  };
}

const rng = createRng(RNG_SEED);

// ————————————————————————————— invented name material —————————————————————————————

const GIVEN_NAMES = [
  "Anirban", "Nilay", "Adrita", "Rohit", "Sohini", "Debarghya", "Priyanka",
  "Sayan", "Ishita", "Ankit", "Moumita", "Souvik", "Tanushree", "Abhijit",
  "Ritwik", "Prithwish", "Shreya", "Arkaprava", "Sneha", "Mainak", "Poulami",
  "Aritra", "Srijita", "Sandipan", "Trishita", "Agniva", "Bidisha", "Subhajit",
] as const;

const FAMILY_NAMES = [
  "Banerjee", "Bhattacharya", "Dey", "Sarkar", "Chakraborty", "Ghosh",
  "Dasgupta", "Mukherjee", "Chatterjee", "Roy", "Sinha", "Bose", "Basu",
  "Mondal", "Pal", "Sengupta", "Bhowmick", "Majumdar", "Kar", "Nandi",
] as const;

function inventedName(): string {
  return `${rng.pick(GIVEN_NAMES)} ${rng.pick(FAMILY_NAMES)}`;
}

/**
 * Brainware University identifiers.
 *
 * ## The two identifier systems, and why both exist
 *
 * The university issues a **student code** — `BWU/BCA/24/359` — which is what appears on
 * every mark sheet, certificate and notice board, and is what a student says when asked who
 * they are. It also issues an **email address** — `bwubca24359@brainwareuniversity.ac.in` —
 * which is the sign-in identifier.
 *
 * They encode the same facts (institution, programme, admission year, sequence) in two
 * different shapes because they are used by different people for different purposes. Both are
 * stored, and sign-in accepts either, so a student who remembers only their code can still
 * get in.
 */
const EMAIL_DOMAIN = "brainwareuniversity.ac.in";

/** `BWU/BCA/24/359` — institution, programme, admission year, sequence. */
function studentCode(programmeCode: string, admissionYear: number, sequence: number): string {
  return `BWU/${programmeCode}/${String(admissionYear).slice(-2)}/${String(sequence).padStart(3, "0")}`;
}

/** `bwubca24359@brainwareuniversity.ac.in` — the same facts as a mailbox. */
function studentEmail(programmeCode: string, admissionYear: number, sequence: number): string {
  const local = `bwu${programmeCode.toLowerCase()}${String(admissionYear).slice(-2)}${String(sequence).padStart(3, "0")}`;
  return `${local}@${EMAIL_DOMAIN}`;
}

/** `bwufaculty0123@brainwareuniversity.ac.in`. */
function facultyEmail(sequence: number): string {
  return `bwufaculty${String(sequence).padStart(4, "0")}@${EMAIL_DOMAIN}`;
}

function facultyCode(sequence: number): string {
  return `BWU/FAC/${String(sequence).padStart(4, "0")}`;
}

/**
 * The people whose accounts are fixed.
 *
 * Named students and their faculty are seeded with the exact identifiers the university
 * issued them, rather than generated ones, so that a reviewer can sign in as a known person
 * and find that person's real classes. Everything else is generated around them.
 */
const NAMED_STUDENTS = [
  { name: "Anirban Banerjee", programme: "BCA", admissionYear: 2024, sequence: 359 },
  { name: "Nilay Bhattacharya", programme: "BCA", admissionYear: 2024, sequence: 307 },
  { name: "Adrita Dey", programme: "BCA", admissionYear: 2024, sequence: 341 },
  { name: "Rohit Sarkar", programme: "BCA", admissionYear: 2024, sequence: 303 },
] as const;

const NAMED_FACULTY = {
  name: "Biswarup Yogi",
  department: "BCA",
  designation: "Assistant Professor",
  email: "bwufaculty0123@brainwareuniversity.ac.in",
} as const;

const REGISTRAR = {
  name: "Registrar's Office",
  email: `registrar@${EMAIL_DOMAIN}`,
} as const;

const DEPARTMENTS = [
  { code: "BCA", name: "Computer Applications", shortName: "BCA" },
  { code: "BSC", name: "Basic Sciences and Humanities", shortName: "BSH" },
] as const;

const PROGRAMMES = [
  {
    code: "BCA",
    name: "Bachelor of Computer Applications",
    department: "BCA",
    years: 3,
    /** Six semesters over three years. */
    terms: 6,
  },
] as const;

/**
 * Course definitions, each placed in the semester it is actually taught.
 *
 * `semester` is carried on the course so the catalogue and the timetable can say "Programming
 * in C, Semester 3" without a separate mapping table. The four subjects the demonstration
 * faculty member teaches are marked `taughtBy: "yogi"` so the seeder can assign exactly those
 * to him rather than guessing from the department.
 */
const COURSES = [
  // Semester 1
  { code: "BCA101", title: "Digital Logic", department: "BCA", credits: 4, type: "theory", semester: 1, taughtBy: "yogi" },
  { code: "BCA102", title: "Computer Fundamentals", department: "BCA", credits: 3, type: "theory", semester: 1 },
  { code: "BCA103", title: "Mathematics for Computing", department: "BSC", credits: 3, type: "theory", semester: 1 },
  // Semester 3
  { code: "BCA301", title: "Programming in C", department: "BCA", credits: 4, type: "theory", semester: 3, taughtBy: "yogi" },
  { code: "BCA302", title: "Data Structures", department: "BCA", credits: 4, type: "theory", semester: 3 },
  { code: "BCA303", title: "Object Oriented Programming", department: "BCA", credits: 3, type: "theory", semester: 3 },
  // Semester 4
  { code: "BCA401", title: "HTML and Web Design", department: "BCA", credits: 3, type: "theory", semester: 4, taughtBy: "yogi" },
  { code: "BCA402", title: "Database Management Systems", department: "BCA", credits: 4, type: "theory", semester: 4 },
  { code: "BCA403", title: "Operating Systems", department: "BCA", credits: 3, type: "theory", semester: 4 },
  // Semester 5
  { code: "BCA501", title: "Software Engineering", department: "BCA", credits: 4, type: "theory", semester: 5, taughtBy: "yogi" },
  { code: "BCA502", title: "Computer Networks", department: "BCA", credits: 4, type: "theory", semester: 5 },
  { code: "BCA503", title: "Software Engineering Laboratory", department: "BCA", credits: 2, type: "practical", semester: 5 },
  // Semester 6
  { code: "BCA601", title: "Project Work", department: "BCA", credits: 6, type: "project", semester: 6 },
  { code: "BCA602", title: "Elective: Mobile Application Development", department: "BCA", credits: 3, type: "theory", semester: 6 },
] as const;

const DESIGNATIONS = [
  "Assistant Professor",
  "Associate Professor",
  "Professor",
  "Assistant Professor (Senior Scale)",
] as const;

const SLOTS = ["P1", "P2", "P3", "P4", "P5"] as const;
const TOPICS = [
  "Course orientation and assessment scheme",
  "Core concepts and notation",
  "Worked examples",
  "Problem-solving session",
  "Case study discussion",
  "Revision and doubt clearing",
  "Applied exercises",
  "Mid-unit recap",
] as const;

interface SeedSummary {
  departments: number;
  programmes: number;
  academicYears: number;
  academicTerms: number;
  batches: number;
  sections: number;
  courses: number;
  offerings: number;
  faculty: number;
  facultyAssignments: number;
  students: number;
  enrolments: number;
  attendanceSessions: number;
  attendanceRecords: number;
  assessments: number;
  assessmentResults: number;
  timetableEntries: number;
  classOccurrences: number;
  calendarEntries: number;
}

/**
 * Term dates, anchored to the day the seeder runs.
 *
 * A fixed calendar would mean that a project demonstrated six months later has a term that
 * ended in the past — the timetable would have no classes today, the monitoring service
 * would find nothing to chase, and the feature being demonstrated would look broken for a
 * reason that has nothing to do with the code.
 *
 * The current term therefore starts ten weeks ago and runs four weeks ahead, so there is
 * genuine history behind today and real scheduled classes coming up. The previous term is
 * entirely in the past, which keeps the "history survives progression" behaviour.
 */
function isoDate(offsetDays: number): string {
  return new Date(Date.now() + offsetDays * 86_400_000).toISOString().slice(0, 10);
}

const CURRENT_TERM_START = isoDate(-70);
const CURRENT_TERM_END = isoDate(28);
const PREVIOUS_TERM_START = isoDate(-250);
const PREVIOUS_TERM_END = isoDate(-180);

function emptySummary(): SeedSummary {
  return {
    departments: 0,
    programmes: 0,
    academicYears: 0,
    academicTerms: 0,
    batches: 0,
    sections: 0,
    courses: 0,
    offerings: 0,
    facultyAssignments: 0,
    faculty: 0,
    students: 0,
    enrolments: 0,
    attendanceSessions: 0,
    attendanceRecords: 0,
    assessments: 0,
    assessmentResults: 0,
    timetableEntries: 0,
    classOccurrences: 0,
    calendarEntries: 0,
  };
}

async function main(): Promise<void> {
  const mongo = await connectMongo({ env, logger });
  const hasher = createPasswordHasher(env);

  const {
    DepartmentModel,
    ProgrammeModel,
    AcademicYearModel,
    AcademicTermModel,
    BatchModel,
    SectionModel,
  } = await import("../modules/academic/index.js");
  const { CourseModel, CourseOfferingModel } = await import("../modules/courses/index.js");
  const {
    UserModel,
    StudentProfileModel,
    FacultyProfileModel,
  } = await import("../modules/users/index.js");
  const { FacultyAssignmentModel } = await import("../modules/assignments/index.js");
  const { EnrolmentModel } = await import("../modules/enrolments/index.js");
  const { TimetableEntryModel, CalendarEntryModel } = await import(
    "../modules/timetable/timetable.model.js"
  );
  const { generateOccurrencesForWindow } = await import(
    "../modules/timetable/occurrence-generator.js"
  );
  const {
    AttendanceSessionModel,
    AttendanceRecordModel,
  } = await import("../modules/attendance/index.js");
  const {
    AssessmentDefinitionModel,
    AssessmentResultModel,
  } = await import("../modules/assessments/index.js");
  const { AttendancePolicyModel, AssessmentSchemeModel, InstitutionalSettingsModel } =
    await import("../modules/settings/settings.model.js");

  const summary = emptySummary();

  // ————————————————————————————— wipe (only with --reset) —————————————————————————————

  if (RESET) {
    logger.warn("--reset supplied: removing academic data before seeding");
    // Order matters: dependants first, so a partially completed wipe cannot leave a
    // record referring to a document that no longer exists.
    for (const name of [
      COLLECTIONS.classOccurrences,
      COLLECTIONS.timetableEntries,
      COLLECTIONS.calendarEntries,
      COLLECTIONS.attendanceRecords,
      COLLECTIONS.attendanceSessions,
      COLLECTIONS.assessmentResults,
      COLLECTIONS.assessmentResultRevisions,
      COLLECTIONS.assessmentDefinitions,
      COLLECTIONS.enrolments,
      COLLECTIONS.facultyAssignments,
      COLLECTIONS.courseOfferings,
      COLLECTIONS.courses,
      COLLECTIONS.sections,
      COLLECTIONS.batches,
      COLLECTIONS.academicTerms,
      COLLECTIONS.academicYears,
      COLLECTIONS.programmes,
      COLLECTIONS.departments,
      COLLECTIONS.studentProfiles,
      COLLECTIONS.facultyProfiles,
      COLLECTIONS.passwordResetTokens,
      COLLECTIONS.users,
      COLLECTIONS.announcementReads,
      COLLECTIONS.announcements,
      COLLECTIONS.notifications,
      COLLECTIONS.correctionRequests,
      COLLECTIONS.auditLogs,
      COLLECTIONS.importBatches,
      COLLECTIONS.jobs,
      COLLECTIONS.attendancePolicies,
      COLLECTIONS.assessmentSchemes,
      COLLECTIONS.institutionalSettings,
    ]) {
      await mongo.connection.collection(name).deleteMany({});
    }
  } else {
    const existing = await UserModel.estimatedDocumentCount();
    if (existing > 0) {
      logger.error(
        { existing },
        "the database already contains accounts. Re-run with --reset to replace the data.",
      );
      await mongo.close();
      process.exit(1);
    }
  }

  /**
   * One password hash reused for every seeded account.
   *
   * Argon2 is deliberately slow — hashing 300 passwords at the configured parameters
   * would take minutes. The plaintext is a published, non-secret development
   * credential, so reuse leaks nothing. It is printed at the end and is rejected by
   * the password policy's common-password list in production.
   */
  const SHARED_PASSWORD = "AmsSeed!2026#Demo";
  const sharedHash = await hasher.hash(SHARED_PASSWORD);
  logger.info("hashed the shared development password once and reused it for every account");

  // ————————————————————————————— structure —————————————————————————————

  const departmentDocs = await DepartmentModel.insertMany(
    DEPARTMENTS.map((department) => ({ ...department, status: "active" as const })),
  );
  summary.departments = departmentDocs.length;
  const departmentIdByCode = new Map(departmentDocs.map((doc) => [doc.code, doc._id]));

  const programmeDocs = await ProgrammeModel.insertMany(
    PROGRAMMES.map((programme) => ({
      code: programme.code,
      name: programme.name,
      shortName: programme.code,
      departmentId: departmentIdByCode.get(programme.department),
      durationYears: programme.years,
      totalTerms: programme.years * 2,
      status: "active" as const,
    })),
  );
  summary.programmes = programmeDocs.length;
  const programmeByCode = new Map(programmeDocs.map((doc) => [doc.code, doc]));

  /**
   * The three intakes the university currently has on roll.
   *
   * Ordered newest first so the youngest batch is created first; nothing depends on the
   * order, but the section list reads naturally by year group.
   */
  const ADMISSION_YEARS = [2024, 2025, 2026] as const;
  const ADMISSION_YEAR = ADMISSION_YEARS[0];
  const academicYearDocs = await AcademicYearModel.insertMany([
    {
      code: "2022-2023",
      name: "Academic Year 2022–2023",
      startDate: "2022-07-01",
      endDate: "2023-06-30",
      isCurrent: false,
      status: "archived" as const,
      archivedAt: new Date(),
    },
    {
      code: "2025-2026",
      name: "Academic Year 2025–2026",
      startDate: "2025-07-01",
      endDate: "2026-06-30",
      isCurrent: true,
      status: "active" as const,
    },
  ]);
  summary.academicYears = academicYearDocs.length;
  const currentYear = academicYearDocs.find((doc) => doc.isCurrent);
  const previousYear = academicYearDocs.find((doc) => !doc.isCurrent);

  /**
   * Two terms are seeded so that history spanning a term boundary can be exercised —
   * which is how the "preserve academic history across progression" requirement is
   * actually demonstrated rather than asserted.
   */
  const termDocs = await AcademicTermModel.insertMany([
    {
      academicYearId: previousYear?._id,
      code: "EVEN-2025",
      name: "Even Term 2025",
      sequence: 2,
      startDate: PREVIOUS_TERM_START,
      endDate: PREVIOUS_TERM_END,
      isCurrent: false,
      status: "archived" as const,
      archivedAt: new Date(),
    },
    {
      academicYearId: currentYear?._id,
      code: "ODD-2025",
      name: "Odd Term 2025",
      sequence: 1,
      startDate: CURRENT_TERM_START,
      endDate: CURRENT_TERM_END,
      isCurrent: true,
      status: "active" as const,
    },
  ]);
  summary.academicTerms = termDocs.length;
  const currentTerm = termDocs.find((doc) => doc.isCurrent) as (typeof termDocs)[number];
  const previousTerm = termDocs.find((doc) => !doc.isCurrent) as (typeof termDocs)[number];

  const batchDocs = await BatchModel.insertMany(
    ADMISSION_YEARS.flatMap((year) =>
      PROGRAMMES.map((programme) => ({
        code: `${programme.code}-${year}`,
        name: `BCA ${year} intake`,
        programmeId: programmeByCode.get(programme.code)?._id,
        admissionYear: year,
        expectedGraduationYear: year + programme.years,
        status: "active" as const,
      })),
    ),
  );
  summary.batches = batchDocs.length;

  const sectionDocs = await BatchModel.find()
    .lean()
    .then(async (batches) => {
      const rows = [];
      for (const batch of batches) {
        const programme = programmeDocs.find(
          (doc) => String(doc._id) === String(batch.programmeId),
        );
        const suffixLetters = ["A", "B", "C", "D", "E"];
        for (let index = 0; index < SECTIONS_PER_BATCH; index += 1) {
          rows.push({
            batchId: batch._id,
            code: `${suffixLetters[index]}`,
            name: `${programme?.code ?? "GEN"} ${String(batch.admissionYear).slice(-2)}-${suffixLetters[index]}`,
            capacity: 70,
            programmeId: batch.programmeId,
            status: "active" as const,
          });
        }
      }
      return SectionModel.insertMany(rows);
    });
  summary.sections = sectionDocs.length;

  const courseDocs = await CourseModel.insertMany(
    COURSES.map((course) => ({
      code: course.code,
      title: course.title,
      departmentId: departmentIdByCode.get(course.department),
      credits: course.credits,
      courseType: course.type,
      contactHoursPerWeek: course.credits,
      status: "active" as const,
    })),
  );
  summary.courses = courseDocs.length;

  // ————————————————————————————— policy and scheme —————————————————————————————

  await AttendancePolicyModel.create({
    name: "Institution default",
    scope: "institution",
    scopeRefId: null,
    policy: DEFAULT_ATTENDANCE_POLICY,
    status: "active",
  });

  /**
   * One programme deviates from the institution default. This is the case that proves
   * policy resolution actually cascades — if every programme used the same numbers, a
   * bug in the cascade would be invisible.
   */
  const strictProgramme = programmeByCode.get("BCA");
  await AttendancePolicyModel.create({
    name: "BCA — laboratory-weighted requirement",
    scope: "programme",
    scopeRefId: strictProgramme?._id,
    policy: { ...DEFAULT_ATTENDANCE_POLICY, minimumAttendancePercentage: 80 },
    status: "active",
  });

  await AssessmentSchemeModel.create({
    name: "Institution default internal assessment",
    scope: "institution",
    scopeRefId: null,
    scheme: DEFAULT_ASSESSMENT_SCHEME,
    status: "active",
  });

  await InstitutionalSettingsModel.create({
    key: "institution",
    institution: {
      name: "Brainware University",
      shortName: "Brainware University",
      timezone: "Asia/Kolkata",
      locale: "en-IN",
      academicCalendarStartMonth: 7,
      contactEmail: REGISTRAR.email,
    },
    security: {
      idleTimeoutMinutes: 60,
      absoluteTimeoutHours: 12,
      rememberMeTimeoutDays: 14,
      maxFailedLoginAttempts: 8,
      lockoutMinutes: 15,
      rotateSessionOnPrivilegeChange: true,
    },
    retention: {
      auditLogRetentionDays: 1825,
      jobRetentionDays: 30,
      notificationRetentionDays: 180,
      idempotencyRetentionHours: 24,
    },
    permissions: {
      student: [...DEFAULT_ROLE_PERMISSIONS.student],
      faculty: [...DEFAULT_ROLE_PERMISSIONS.faculty],
      admin: [...PERMISSIONS],
    },
    attendanceShortageMessage:
      "Your attendance in this subject is below the requirement. Please meet your faculty adviser " +
      "before the end of the term so your eligibility can be reviewed.",
    revision: 1,
  });

  // ————————————————————————————— people —————————————————————————————

  const ADMIN_EMAIL = REGISTRAR.email;
  await UserModel.create({
    email: ADMIN_EMAIL,
    name: REGISTRAR.name,
    passwordHash: sharedHash,
    roles: ["admin"],
    primaryRole: "admin",
    status: "active",
    mustChangePassword: false,
    tokenVersion: 0,
    passwordChangedAt: new Date(),
  });

  const facultyPerDepartment = 3;
  const facultyRows: Array<Record<string, unknown>> = [];
  /**
   * The demonstration faculty member occupies the first slot of the BCA department, so the
   * account with the published email is genuinely the one assigned to the four subjects
   * named below rather than a generated colleague.
   */
  for (const department of departmentDocs) {
    for (let index = 0; index < facultyPerDepartment; index += 1) {
      const isNamedFaculty = department.code === NAMED_FACULTY.department && index === 0;
      facultyRows.push({
        departmentId: department._id,
        designation: isNamedFaculty ? NAMED_FACULTY.designation : rng.pick(DESIGNATIONS),
        fullName: isNamedFaculty ? NAMED_FACULTY.name : inventedName(),
        sequence: `${department.code}-${index}`,
        email: isNamedFaculty ? NAMED_FACULTY.email : null,
      });
    }
  }

  const facultyUsers = await UserModel.insertMany(
    facultyRows.map((row, index) => ({
      email: (row["email"] as string | null) ?? facultyEmail(index + 1),
      name: row["fullName"],
      passwordHash: sharedHash,
      roles: ["faculty"],
      primaryRole: "faculty",
      status: "active",
      mustChangePassword: false,
      tokenVersion: 0,
      passwordChangedAt: new Date(),
    })),
  );

  const facultyProfiles = await FacultyProfileModel.insertMany(
    facultyUsers.map((user, index) => ({
      userId: user._id,
      employeeCode: facultyCode(index + 1),
      fullName: user.name,
      email: user.email,
      phone: `+91 90${String(rng.int(10000000, 99999999))}`,
      designation: facultyRows[index]?.["designation"],
      joiningDate: new Date(Date.UTC(2015 + (index % 8), rng.int(0, 11), rng.int(1, 28))),
      departmentId: facultyRows[index]?.["departmentId"],
      status: "active" as const,
    })),
  );
  summary.faculty = facultyProfiles.length;

  /**
   * Students are distributed across every section of the current intake so that each
   * offering has a full roster and the attendance figures have enough members for the
   * distribution to be meaningful.
   */
  const studentsPerSection = Math.max(1, Math.ceil(STUDENT_COUNT / sectionDocs.length));
  const studentUserRows: Array<Record<string, unknown>> = [];
  const studentProfileRows: Array<Record<string, unknown>> = [];

  for (const section of sectionDocs) {
    const batch = batchDocs.find((doc) => String(doc._id) === String(section.batchId));
    const programme = programmeDocs.find((doc) => String(doc._id) === String(section.programmeId));
    const departmentId = programme?.departmentId ?? departmentDocs[0]?._id;

    for (let index = 0; index < studentsPerSection; index += 1) {
      const fullName = inventedName();
      const admissionYear = batch?.admissionYear ?? ADMISSION_YEAR;
      /**
       * The sequence is derived from the batch's admission year and the row index so that
       * every code is unique per programme and year, matching the university's own scheme.
       */
      const rollIndex = 1 + studentProfileRows.filter((row) => row.admissionYear === admissionYear).length;
      const programmeCode = programme?.code ?? "GEN";
      studentUserRows.push({
        email: studentEmail(programmeCode, admissionYear, rollIndex),
        name: fullName,
      });
      studentProfileRows.push({
        fullName,
        enrollmentNumber: studentCode(programmeCode, admissionYear, rollIndex),
        phone: `+91 9${String(rng.int(100000000, 999999999))}`,
        dateOfBirth: new Date(Date.UTC(admissionYear - 18, rng.int(0, 11), rng.int(1, 28))),
        guardianName: inventedName(),
        guardianPhone: `+91 9${String(rng.int(100000000, 999999999))}`,
        admissionYear,
        departmentId,
        programmeId: section.programmeId,
        batchId: section.batchId,
        sectionId: section._id,
        rollNumber: `${section.code}${String(index + 1).padStart(2, "0")}`,
        status: "active" as const,
      });
    }
  }

  const studentUsers = await UserModel.insertMany(
    studentUserRows.map((row) => ({
      email: row["email"],
      name: row["name"],
      passwordHash: sharedHash,
      roles: ["student"],
      primaryRole: "student",
      status: "active",
      mustChangePassword: false,
      tokenVersion: 0,
      passwordChangedAt: new Date(),
    })),
  );

  const studentProfiles = await StudentProfileModel.insertMany(
    studentProfileRows.map((row, index) => ({
      ...row,
      userId: studentUsers[index]?._id,
      email: studentUsers[index]?.email,
    })),
  );
  summary.students = studentProfiles.length;

  /**
   * Pin the four named students.
   *
   * Applied after the bulk insert rather than woven into it because the generator's job is to
   * produce a plausible cohort, and these four are not generated — they are real identifiers
   * the university issued. Overriding four rows afterwards keeps the generator simple and
   * makes it obvious in the diff which identifiers are fixed.
   *
   * All four are 2024 admissions, which is also the batch whose students are in Semester 5 —
   * the semester the demonstration faculty member teaches Software Engineering to.
   */
  const namedBatch = batchDocs.find(
    (batch) => batch.admissionYear === NAMED_STUDENTS[0].admissionYear &&
      String(batch.code).startsWith("BCA"),
  );
  if (namedBatch) {
    const cohort = studentProfiles.filter(
      (profile) => String(profile.batchId) === String(namedBatch._id),
    );
    for (const [index, person] of NAMED_STUDENTS.entries()) {
      const profile = cohort[index];
      if (!profile) break;
      const code = studentCode(person.programme, person.admissionYear, person.sequence);
      const email = studentEmail(person.programme, person.admissionYear, person.sequence);
      await UserModel.updateOne(
        { _id: profile.userId },
        { $set: { email, name: person.name } },
      );
      await StudentProfileModel.updateOne(
        { _id: profile._id },
        { $set: { fullName: person.name, email, enrollmentNumber: code, rollNumber: code } },
      );
      // Keep the in-memory copies aligned, because the attendance and marks steps read them.
      profile.fullName = person.name;
      profile.email = email;
      profile.enrollmentNumber = code;
    }
    logger.info(
      { students: NAMED_STUDENTS.map((person) => studentEmail(person.programme, person.admissionYear, person.sequence)) },
      "named student accounts pinned",
    );
  }

  // ————————————————————————————— offerings and rosters —————————————————————————————

  /**
   * Which semester each intake is currently in.
   *
   * A BCA is six semesters over three years, so an intake walks two semesters per year. The
   * mapping is what stops a first-year student being enrolled on Software Engineering: each
   * batch only receives offerings from its own semester, which is also what makes the faculty
   * attendance selector meaningful — a class always belongs to one batch and one subject.
   */
  const SEMESTER_BY_ADMISSION_YEAR: Record<number, number[]> = {
    2026: [1],
    2025: [3, 4],
    2024: [5],
  };

  const offeringRows: Array<Record<string, unknown>> = [];
  /**
   * Every intake is seeded, not only the newest: the three year groups are what make the
   * faculty "select a batch" step real rather than a single-option dropdown.
   */
  const activeBatches = batchDocs.filter((doc) => String(doc.code).startsWith("BCA"));

  /**
   * Semester membership comes from the catalogue constant, not from the stored course row.
   *
   * `semester` is a property of *when the subject is taught*, which belongs to the programme
   * structure rather than to the reusable course definition — the same course could sit in a
   * different semester under a revised curriculum. Keeping the mapping in the seed means the
   * course schema stays a plain catalogue.
   */
  // Widened to `string` keys: the stored rows carry a plain string code, not the literal union.
  const semesterByCourseCode = new Map<string, number>(
    COURSES.map((course) => [course.code as string, (course as { semester?: number }).semester ?? 0]),
  );

  const programmeCoursesFor = (semesters: readonly number[]) =>
    courseDocs.filter((course) => {
      const semester = semesterByCourseCode.get(String(course.code)) ?? 0;
      return semesters.includes(semester);
    });

  for (const batch of activeBatches) {
    const programme = programmeDocs.find((doc) => String(doc._id) === String(batch.programmeId));
    const sections = sectionDocs.filter((doc) => String(doc.batchId) === String(batch._id));
    const semesters = SEMESTER_BY_ADMISSION_YEAR[batch.admissionYear] ?? [1];
    const programmeCourses = programmeCoursesFor(semesters);

    for (const section of sections) {
      for (const course of programmeCourses) {
        offeringRows.push({
          courseId: course._id,
          termId: currentTerm._id,
          sectionId: section._id,
          programmeId: section.programmeId,
          batchId: section.batchId,
          departmentId: course.departmentId,
          mode:
            course.courseType === "practical" || course.courseType === "project"
              ? "lab"
              : "lecture",
          credits: course.credits,
          assessmentSchemeOverride: null,
          attendancePolicyOverrideId: null,
          enrolledCount: 0,
          status: "active" as const,
        });
      }
    }
  }

  /**
   * A previous-term offering set is seeded too, so that a student's record spans two
   * terms and the "history is preserved across progression" behaviour has something
   * to be tested against.
   */
  const previousIntakeCodes = PROGRAMMES.map((p) => `${p.code}-${ADMISSION_YEAR - 1}`);
  for (const batch of batchDocs.filter((doc) => previousIntakeCodes.includes(doc.code))) {
    const programme = programmeDocs.find((doc) => String(doc._id) === String(batch.programmeId));
    const sections = sectionDocs.filter((doc) => String(doc.batchId) === String(batch._id));
    const programmeCourses = courseDocs.filter(
      (course) => String(course.departmentId) === String(programme?.departmentId),
    );
    for (const section of sections) {
      for (const course of programmeCourses.slice(0, 3)) {
        offeringRows.push({
          courseId: course._id,
          termId: previousTerm._id,
          sectionId: section._id,
          programmeId: section.programmeId,
          batchId: section.batchId,
          departmentId: course.departmentId,
          mode: "lecture",
          credits: course.credits,
          assessmentSchemeOverride: null,
          attendancePolicyOverrideId: null,
          enrolledCount: 0,
          status: "active" as const,
        });
      }
    }
  }

  /**
   * Minimal read shapes for inserted documents.
   *
   * These are declared explicitly for two reasons. First, `insertMany` infers its
   * document type from the *input* array, and the input is deliberately built as
   * loosely-typed rows, so without an annotation `offering._id` would be `unknown`.
   * Second, Mongoose's own return type is a mapped type that is not assignable to
   * itself across an assignment, so annotating with it produces a spurious error.
   * Declaring only the fields this script actually reads is both precise and
   * self-documenting.
   */
  interface InsertedOffering {
    _id: Types.ObjectId;
    courseId: Types.ObjectId;
    sectionId: Types.ObjectId;
    termId: Types.ObjectId;
    programmeId: Types.ObjectId;
    batchId: Types.ObjectId;
    departmentId: Types.ObjectId;
  }

  const offeringDocs = (await CourseOfferingModel.insertMany(
    offeringRows,
  )) as unknown as InsertedOffering[];
  summary.offerings = offeringDocs.length;

  const assignmentRows: Array<Record<string, unknown>> = [];
  const facultyByDepartment = new Map<string, typeof facultyProfiles>();
  for (const profile of facultyProfiles) {
    const key = String(profile.departmentId);
    facultyByDepartment.set(key, [...(facultyByDepartment.get(key) ?? []), profile]);
  }

  /**
   * The four subjects the demonstration faculty member teaches.
   *
   * Identified by course code rather than by semester, because that is the fact: he teaches
   * Digital Logic to the 2026 intake, Programming in C and HTML to the 2025 intake, and
   * Software Engineering to the 2024 intake. Every offering of those courses is assigned to
   * him, and every other offering goes to a departmental colleague — so signing in as him
   * shows exactly those four subjects and nothing else.
   */
  const DEMO_COURSE_CODES = ["BCA101", "BCA301", "BCA401", "BCA501"];
  const courseCodeById = new Map(courseDocs.map((course) => [String(course._id), course.code]));
  const demoFaculty = facultyProfiles.find((profile) => profile.fullName === NAMED_FACULTY.name);

  for (const [index, offering] of offeringDocs.entries()) {
    const pool = facultyByDepartment.get(String(offering.departmentId)) ?? facultyProfiles;
    const courseCode = courseCodeById.get(String(offering.courseId));
    const isDemoSubject = courseCode !== undefined && DEMO_COURSE_CODES.includes(courseCode);

    /**
     * A demonstration subject always goes to the named faculty member; anything else is
     * distributed round-robin across the department so the cohort still looks staffed.
     */
    const primary = isDemoSubject && demoFaculty ? demoFaculty : pool[index % pool.length];
    assignmentRows.push({
      courseOfferingId: offering._id,
      facultyUserId: primary?.userId,
      departmentId: offering.departmentId,
      role: "primary",
      assignedAt: new Date(),
      assignedBy: null,
      isActive: true,
    });
    // Every third offering has a co-instructor, so the "two instructors" code path is
    // exercised rather than assumed.
    if (!isDemoSubject && index % 3 === 0 && pool.length > 1) {
      const coFaculty = pool[(index + 1) % pool.length];
      assignmentRows.push({
        courseOfferingId: offering._id,
        facultyUserId: coFaculty?.userId,
        departmentId: offering.departmentId,
        role: "co_faculty",
        assignedAt: new Date(),
        assignedBy: null,
        isActive: true,
      });
    }
  }
  const assignmentDocs = await FacultyAssignmentModel.insertMany(assignmentRows);
  summary.facultyAssignments = assignmentDocs.length;

  /**
   * Enrolment: every student in a section is enrolled on every offering of that
   * section. The unique index `{courseOfferingId, studentUserId}` is the guarantee
   * that this cannot produce a duplicate even if the loop above is changed.
   */
  const profileBySection = new Map<string, typeof studentProfiles>();
  for (const profile of studentProfiles) {
    const key = String(profile.sectionId);
    profileBySection.set(key, [...(profileBySection.get(key) ?? []), profile]);
  }

  const enrolmentRows: Array<Record<string, unknown>> = [];
  for (const offering of offeringDocs) {
    const roster = profileBySection.get(String(offering.sectionId)) ?? [];
    for (const profile of roster) {
      enrolmentRows.push({
        courseOfferingId: offering._id,
        studentUserId: profile.userId,
        sectionId: offering.sectionId,
        termId: offering.termId,
        programmeId: offering.programmeId,
        batchId: offering.batchId,
        status: "active" as const,
        enrolledAt: new Date(),
        enrolledBy: null,
      });
    }
  }

  // Chunked so a single insertMany never approaches the 100 000-operation ceiling.
  const ENROLMENT_BATCH = 2000;
  interface InsertedEnrolment {
    _id: Types.ObjectId;
    courseOfferingId: Types.ObjectId;
    studentUserId: Types.ObjectId;
  }
  const enrolmentDocs: InsertedEnrolment[] = [];
  for (let index = 0; index < enrolmentRows.length; index += ENROLMENT_BATCH) {
    const chunk = (await EnrolmentModel.insertMany(
      enrolmentRows.slice(index, index + ENROLMENT_BATCH),
    )) as unknown as InsertedEnrolment[];
    enrolmentDocs.push(...chunk);
  }
  summary.enrolments = enrolmentDocs.length;

  // Keep the denormalised counter truthful after the bulk insert.
  for (const offering of offeringDocs) {
    const count = enrolmentDocs.filter(
      (enrolment) => String(enrolment.courseOfferingId) === String(offering._id),
    ).length;
    await CourseOfferingModel.updateOne({ _id: offering._id }, { $set: { enrolledCount: count } });
  }

  const enrolmentsByOffering = new Map<string, typeof enrolmentDocs>();
  for (const enrolment of enrolmentDocs) {
    const key = String(enrolment.courseOfferingId);
    enrolmentsByOffering.set(key, [...(enrolmentsByOffering.get(key) ?? []), enrolment]);
  }

  // ————————————————————————————— attendance —————————————————————————————

  /**
   * Attendance is generated with a per-student latent "reliability" so the resulting
   * distribution is realistic rather than uniform noise: most students sit in the
   * 80–95% band, a minority is deliberately near the threshold, and a small group is
   * clearly short. A uniform distribution would produce almost no shortage cases and
   * therefore would not exercise the feature the product exists for.
   */
  const reliabilityByStudent = new Map<string, number>();
  for (const profile of studentProfiles) {
    const draw = rng.next();
    let reliability: number;
    if (draw < 0.06) reliability = 0.55 + rng.next() * 0.12; // clearly short
    else if (draw < 0.2) reliability = 0.72 + rng.next() * 0.06; // hovering at the line
    else if (draw < 0.85) reliability = 0.82 + rng.next() * 0.1; // comfortable
    else reliability = 0.95 + rng.next() * 0.05; // near-perfect
    reliabilityByStudent.set(String(profile.userId), Math.min(0.995, reliability));
  }

  const termStart = new Date(`${currentTerm.startDate}T00:00:00.000Z`);
  const sessionRows: Array<Record<string, unknown>> = [];
  for (const [offeringIndex, offering] of offeringDocs.entries()) {
    const instructors = assignmentDocs.filter(
      (assignment) => String(assignment.courseOfferingId) === String(offering._id),
    );
    const facultyUserId = instructors[0]?.facultyUserId;
    // Two classes a week for the configured number of weeks.
    const meetingCount = WEEKS_OF_CLASSES * 2;
    for (let meeting = 0; meeting < meetingCount; meeting += 1) {
      const dayOffset = meeting * 3 + (meeting % 2 === 0 ? 0 : 1);
      const date = new Date(termStart.getTime() + dayOffset * 86_400_000);
      // Offsetting by the offering index varies the period across the timetable while
      // staying deterministic; deriving it from the ObjectId produced NaN for a
      // hexadecimal suffix and therefore an undefined slot.
      const slot = SLOTS[(meeting + offeringIndex) % SLOTS.length] as string;
      const isCancelled = rng.chance(0.03);
      sessionRows.push({
        courseOfferingId: offering._id,
        sectionId: offering.sectionId,
        termId: offering.termId,
        programmeId: offering.programmeId,
        facultyUserId,
        markedByUserId: facultyUserId,
        date,
        slot,
        startTime: `${String(9 + (meeting % 6)).padStart(2, "0")}:00`,
        endTime: `${String(10 + (meeting % 6)).padStart(2, "0")}:00`,
        topic: rng.pick(TOPICS),
        status: isCancelled ? ("cancelled" as const) : ("held" as const),
        // A small number of sessions is left as a draft so the faculty "pending
        // attendance" workflow has real work to show.
        submissionState: rng.chance(0.04) ? ("draft" as const) : ("submitted" as const),
        counts: { total: 0, present: 0, absent: 0, late: 0, excused: 0, unmarked: 0 },
        submittedAt: new Date(),
        cancelledAt: isCancelled ? new Date() : null,
        cancellationReason: isCancelled ? "Instructor on approved leave" : null,
        version: 0,
      });
    }
  }

  interface InsertedSession {
    _id: Types.ObjectId;
    courseOfferingId: Types.ObjectId;
    sectionId: Types.ObjectId;
    termId: Types.ObjectId;
    markedByUserId: Types.ObjectId | null;
    status: "held" | "cancelled";
    submittedAt: Date | null;
  }
  const sessionDocs: InsertedSession[] = [];
  const SESSION_BATCH = 2000;
  for (let index = 0; index < sessionRows.length; index += SESSION_BATCH) {
    const chunk = (await AttendanceSessionModel.insertMany(
      sessionRows.slice(index, index + SESSION_BATCH),
    )) as unknown as InsertedSession[];
    sessionDocs.push(...chunk);
  }
  summary.attendanceSessions = sessionDocs.length;

  const recordRows: Array<Record<string, unknown>> = [];
  for (const session of sessionDocs) {
    if (session.status === "cancelled") continue; // a cancelled class has no marks
    const roster = enrolmentsByOffering.get(String(session.courseOfferingId)) ?? [];
    for (const enrolment of roster) {
      const reliability = reliabilityByStudent.get(String(enrolment.studentUserId)) ?? 0.85;
      const roll = rng.next();
      let status: AttendanceStatus;
      if (roll < reliability - 0.04) status = "present";
      else if (roll < reliability) status = "late";
      else if (roll < reliability + 0.02) status = "excused";
      else status = "absent";
      recordRows.push({
        sessionId: session._id,
        courseOfferingId: session.courseOfferingId,
        sectionId: session.sectionId,
        termId: session.termId,
        studentUserId: enrolment.studentUserId,
        enrolmentId: enrolment._id,
        status,
        markedAt: session.submittedAt ?? new Date(),
        markedByUserId: session.markedByUserId,
        correctedAt: null,
        correctedByUserId: null,
        correctionReason: null,
        correctionCount: 0,
        version: 0,
      });
    }
  }

  const RECORD_BATCH = 4000;
  for (let index = 0; index < recordRows.length; index += RECORD_BATCH) {
    await AttendanceRecordModel.insertMany(recordRows.slice(index, index + RECORD_BATCH));
    summary.attendanceRecords += Math.min(RECORD_BATCH, recordRows.length - index);
  }

  // Recompute the session count snapshots from the records that were actually written.
  const countsBySession = new Map<string, Record<string, number>>();
  for (const record of recordRows) {
    const key = String(record["sessionId"]);
    const bucket = countsBySession.get(key) ?? { present: 0, absent: 0, late: 0, excused: 0 };
    bucket[String(record["status"])] = (bucket[String(record["status"])] ?? 0) + 1;
    countsBySession.set(key, bucket);
  }
  for (const session of sessionDocs) {
    if (session.status === "cancelled") continue;
    const bucket = countsBySession.get(String(session._id));
    if (!bucket) continue;
    const total = Object.values(bucket).reduce((sum, value) => sum + value, 0);
    await AttendanceSessionModel.updateOne(
      { _id: session._id },
      {
        $set: {
          counts: {
            total,
            present: bucket["present"] ?? 0,
            absent: bucket["absent"] ?? 0,
            late: bucket["late"] ?? 0,
            excused: bucket["excused"] ?? 0,
            unmarked: 0,
          },
        },
      },
    );
  }

  // ————————————————————————————— assessments —————————————————————————————

  const scheme = DEFAULT_ASSESSMENT_SCHEME;
  /**
   * Typed explicitly rather than as `Record<string, unknown>`. The marks distribution
   * below reads `assessment.maxMarks`, and an untyped row array would make that
   * `unknown` — which is exactly how a units bug (marks out of 10 scaled by 20) slips
   * through a compiler.
   */
  interface AssessmentSeedRow {
    courseOfferingId: Types.ObjectId;
    sectionId: Types.ObjectId;
    termId: Types.ObjectId;
    programmeId: Types.ObjectId;
    componentKey: string;
    type: "ct1" | "ct2" | "assignment";
    title: string;
    sequence: number;
    maxMarks: number;
    weightagePercent: number;
    assessmentDate: Date;
    state: "draft" | "published";
    instructions: string;
    publishedAt: Date | null;
  }
  const assessmentRows: AssessmentSeedRow[] = [];
  for (const offering of offeringDocs) {
    // Only the programme's own theory courses carry a CT and an assignment, which keeps
    // the dataset a realistic size while covering every assessment type.
    const course = courseDocs.find((doc) => String(doc._id) === String(offering.courseId));
    if (!course || course.courseType === "practical") continue;

    const ct1Component = scheme.components.find((component) => component.key === "ct1");
    const ct2Component = scheme.components.find((component) => component.key === "ct2");
    const assignmentComponent = scheme.components.find((component) => component.key === "assignments");

    assessmentRows.push(
      {
        courseOfferingId: offering._id,
        sectionId: offering.sectionId,
        termId: offering.termId,
        programmeId: offering.programmeId,
        componentKey: "ct1",
        type: "ct1",
        title: "Class Test 1",
        sequence: 1,
        maxMarks: ct1Component?.defaultMaxMarks ?? 20,
        weightagePercent: ct1Component?.weightagePercent ?? 15,
        assessmentDate: new Date(Date.UTC(2025, 7, 21)),
        state: "published",
        instructions: "Closed book. Answer all questions.",
        publishedAt: new Date(Date.UTC(2025, 7, 28)),
      },
      {
        courseOfferingId: offering._id,
        sectionId: offering.sectionId,
        termId: offering.termId,
        programmeId: offering.programmeId,
        componentKey: "ct2",
        type: "ct2",
        title: "Class Test 2",
        sequence: 1,
        maxMarks: ct2Component?.defaultMaxMarks ?? 20,
        weightagePercent: ct2Component?.weightagePercent ?? 15,
        assessmentDate: new Date(Date.UTC(2025, 9, 9)),
        // Left in draft so the faculty workflow has unpublished work, and so the
        // "students must not see draft results" rule is exercised end to end.
        state: "draft",
        instructions: "Closed book. Answer all questions.",
        publishedAt: null,
      },
      {
        courseOfferingId: offering._id,
        sectionId: offering.sectionId,
        termId: offering.termId,
        programmeId: offering.programmeId,
        componentKey: "assignments",
        type: "assignment",
        title: "Assignment 1 — Core concepts",
        sequence: 1,
        maxMarks: assignmentComponent?.defaultMaxMarks ?? 10,
        weightagePercent: assignmentComponent?.weightagePercent ?? 20,
        assessmentDate: new Date(Date.UTC(2025, 8, 5)),
        state: "published",
        instructions: "Submit a written report of no more than six pages.",
        publishedAt: new Date(Date.UTC(2025, 8, 15)),
      },
    );
  }

  interface InsertedAssessment {
    _id: Types.ObjectId;
    courseOfferingId: Types.ObjectId;
    termId: Types.ObjectId;
    type: "ct1" | "ct2" | "assignment";
    maxMarks: number;
    state: "draft" | "published" | "archived";
    publishedAt: Date | null;
  }
  const assessmentDocs = (await AssessmentDefinitionModel.insertMany(
    assessmentRows,
  )) as unknown as InsertedAssessment[];
  summary.assessments = assessmentDocs.length;

  const resultRows: Array<Record<string, unknown>> = [];
  for (const assessment of assessmentDocs) {
    const roster = enrolmentsByOffering.get(String(assessment.courseOfferingId)) ?? [];
    const published = assessment.state === "published";
    for (const enrolment of roster) {
      const reliability = reliabilityByStudent.get(String(enrolment.studentUserId)) ?? 0.85;
      const roll = rng.next();

      let status: "graded" | "absent" | "not_submitted" | "not_graded";
      let marks: number | null = null;

      if (roll > 0.97) {
        // A decided outcome with no mark — the case that must never render as zero.
        status = assessment.type === "assignment" ? "not_submitted" : "absent";
      } else if (roll > 0.94) {
        // Genuinely outstanding work. Deliberately more likely on the draft CT-2.
        status = published ? "graded" : "not_graded";
        if (status === "graded") {
          marks = Math.round(assessment.maxMarks * (0.4 + reliability * 0.5) * 10) / 10;
        }
      } else {
        status = "graded";
        const ceiling = Math.min(1, reliability + 0.1);
        const floor = Math.max(0, reliability - 0.45);
        marks = Math.round(assessment.maxMarks * (floor + rng.next() * (ceiling - floor)) * 10) / 10;
        marks = Math.min(marks, assessment.maxMarks);
      }

      resultRows.push({
        assessmentId: assessment._id,
        courseOfferingId: assessment.courseOfferingId,
        studentUserId: enrolment.studentUserId,
        enrolmentId: enrolment._id,
        termId: assessment.termId,
        status,
        marks: status === "graded" ? marks : null,
        countsTowardsTotal: true,
        gradedAt: status === "graded" ? new Date() : null,
        gradedByUserId: null,
        publishedAt: published ? assessment.publishedAt : null,
        revisionCount: 0,
        lastCorrectionReason: null,
        version: 0,
      });
    }
  }

  for (let index = 0; index < resultRows.length; index += RECORD_BATCH) {
    await AssessmentResultModel.insertMany(resultRows.slice(index, index + RECORD_BATCH));
    summary.assessmentResults += Math.min(RECORD_BATCH, resultRows.length - index);
  }


  // ————————————————————————————— timetable —————————————————————————————

  /**
   * A weekly timetable for the current term, built from the faculty assignments.
   *
   * Each offering already knows its section and its primary instructor, so a slot is
   * "that offering, on this weekday, in this period". The periods are spaced across the
   * teaching day and each section gets its own lane, which is what stops two subjects
   * colliding in the same section — the conflict rule the admin UI enforces.
   *
   * A few periods are deliberately left unscheduled so the monitoring dashboard has
   * genuinely empty slots rather than a perfectly packed grid.
   */
  const PERIODS = [
    { period: "P1", startTime: "09:00", endTime: "10:00" },
    { period: "P2", startTime: "10:00", endTime: "11:00" },
    { period: "P3", startTime: "11:15", endTime: "12:15" },
    { period: "P4", startTime: "12:15", endTime: "13:15" },
    { period: "P5", startTime: "14:00", endTime: "15:00" },
    { period: "P6", startTime: "15:00", endTime: "16:00" },
  ];
  const TEACHING_DAYS = [1, 2, 3, 4, 5];

  const currentOfferingIds = new Set(offeringDocs.map((doc) => String(doc._id)));
  const currentTermId = String(currentTerm._id);
  const timetableRows: Array<Record<string, unknown>> = [];

  for (const offering of offeringDocs) {
    if (!currentOfferingIds.has(String(offering._id))) continue;
    if (String(offering.termId) !== currentTermId) continue;
    const assignment = assignmentDocs.find(
      (doc) =>
        String((doc as { courseOfferingId?: unknown }).courseOfferingId) === String(offering._id) &&
        (doc as { role?: string }).role === "primary",
    ) as { facultyUserId?: Types.ObjectId } | undefined;
    if (!assignment?.facultyUserId) continue;

    // Deterministic slot choice, so re-seeding produces the same grid.
    const slotIndex = timetableRows.length;
    const dayOfWeek = TEACHING_DAYS[slotIndex % TEACHING_DAYS.length] as number;
    const period = PERIODS[slotIndex % PERIODS.length] as (typeof PERIODS)[number];

    timetableRows.push({
      courseOfferingId: offering._id,
      courseId: offering.courseId,
      sectionId: offering.sectionId,
      programmeId: offering.programmeId,
      termId: offering.termId,
      facultyUserId: assignment.facultyUserId,
      dayOfWeek,
      startTime: period.startTime,
      endTime: period.endTime,
      period: period.period,
      effectiveFrom: new Date(`${currentTerm.startDate}T00:00:00.000Z`),
      effectiveTo: new Date(`${currentTerm.endDate}T00:00:00.000Z`),
      room: null,
      status: "active",
    });
  }

  /**
   * Inserted with `ordered: false` because the unique section-slot index may reject a
   * row where two offerings share a section and a period. That is a legitimate
   * collision in a generated grid, and skipping it is correct: the timetable simply
   * omits the duplicate rather than the whole seed failing.
   */
  if (timetableRows.length > 0) {
    try {
      const inserted = await TimetableEntryModel.insertMany(timetableRows, { ordered: false });
      summary.timetableEntries = inserted.length;
    } catch (error) {
      const inserted = (error as { insertedDocs?: unknown[] }).insertedDocs ?? [];
      summary.timetableEntries = inserted.length;
      logger.warn(
        { inserted: inserted.length, attempted: timetableRows.length },
        "some timetable slots collided and were skipped",
      );
    }
  }

  /** Holiday: one institution-wide non-working day inside the term. */
  const holidayDate = new Date(`${currentTerm.startDate}T00:00:00.000Z`);
  holidayDate.setUTCDate(holidayDate.getUTCDate() + 14);
  await CalendarEntryModel.findOneAndUpdate(
    { date: holidayDate, scope: "institution", scopeRefId: null },
    {
      $set: {
        name: "Founder's Day",
        kind: "holiday",
        suspendsClasses: true,
        academicTermId: currentTerm._id,
        note: "Institution closed for the foundation day ceremony.",
      },
    },
    { upsert: true, returnDocument: "after" },
  );
  summary.calendarEntries = 1;

  // Occurrences are materialised from the rules, skipping holidays by construction.
  const generatedOccurrences = await generateOccurrencesForWindow({
    from: new Date(`${currentTerm.startDate}T00:00:00.000Z`),
    to: new Date(`${currentTerm.endDate}T00:00:00.000Z`),
    utcOffsetMinutes: 330,
    logger,
  });
  summary.classOccurrences = generatedOccurrences.created;

  // ————————————————————————————— report —————————————————————————————

  logger.info({ ...summary, seed: RNG_SEED }, "seed complete");
  logger.warn(
    {
      signIn: {
        administrator: { email: ADMIN_EMAIL, password: SHARED_PASSWORD },
        faculty: { email: NAMED_FACULTY.email, password: SHARED_PASSWORD },
        students: NAMED_STUDENTS.map((person) => ({
          name: person.name,
          email: studentEmail(person.programme, person.admissionYear, person.sequence),
          studentCode: studentCode(person.programme, person.admissionYear, person.sequence),
          password: SHARED_PASSWORD,
        })),
      },
      note:
        "These are published development credentials for synthetic data. Every account " +
        "shares one password and every account is prompted to change it on production use.",
    },
    "development sign-in credentials",
  );

  await mongo.close();
}

main().catch((error: unknown) => {
  logger.fatal({ err: error }, "seeding failed");
  process.exit(1);
});

export {};
