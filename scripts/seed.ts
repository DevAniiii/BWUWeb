/**
 * Run: npx tsx scripts/seed.ts
 */
import mongoose from "mongoose";
import bcrypt from "bcryptjs";
import * as dotenv from "dotenv";

dotenv.config({ path: ".env.local" });

const MONGODB_URI = process.env.MONGODB_URI!;
if (!MONGODB_URI) { console.error("❌ MONGODB_URI not found"); process.exit(1); }

const UserSchema = new mongoose.Schema({
  studentCode: { type: String, required: true, unique: true, uppercase: true },
  name:        { type: String, required: true },
  email:       { type: String },
  password:    { type: String, required: true },
  role:        { type: String, enum: ["student","admin"], default: "student" },
  isActive:    { type: Boolean, default: true },
}, { timestamps: true });

const StudentSchema = new mongoose.Schema({
  user:         { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true },
  studentCode:  { type: String, required: true },
  // name fields
  firstName:    { type: String },
  middleName:   { type: String },
  surname:      { type: String },
  name:         { type: String, required: true },
  // academic
  campus:       { type: String, default: "Barasat" },
  universityEmail: { type: String },
  batchName:    { type: String },
  department:   { type: String, required: true },
  course:       { type: String, required: true },
  batch:        { type: String, required: true },
  semester:     { type: Number, required: true },
  rollNumber:   { type: String, required: true },
  abcId:        { type: String },
  // personal
  mobile1:      { type: String },
  mobile2:      { type: String },
  bloodGroup:   { type: String },
  dateOfBirth:  { type: Date },
  religion:     { type: String },
  caste:        { type: String },
  nationality:  { type: String },
  // address
  presentAddress:  { type: String },
  presentCity:     { type: String },
  presentDistrict: { type: String },
  presentState:    { type: String },
  presentPin:      { type: String },
  aadharCard:      { type: String },
  // guardian
  fatherName:   { type: String },
  fatherMobile: { type: String },
  motherName:   { type: String },
  motherMobile: { type: String },
  // academic data
  results: [{ semester: Number, subject: String, subjectCode: String, marks: Number, maxMarks: Number, grade: String, status: String, _id: false }],
  sgpa:    [{ semester: Number, sgpa: Number, cgpa: Number, _id: false }],
  attendance: [{ subjectCode: String, subject: String, present: Number, total: Number, _id: false }],
  activityPoints: [{ title: String, category: String, points: Number, date: Date, verifiedBy: String, _id: false }],
  lecturePlan: [{ subjectCode: String, subject: String, totalTopics: Number, completedTopics: Number, faculty: String, _id: false }],
  // fees
  totalFee:    { type: Number, default: 0 },
  paidFee:     { type: Number, default: 0 },
  feeDueDate:  { type: Date },
  admissionStatus: { type: String, default: "approved" },
}, { timestamps: true });

const User    = mongoose.models.User    ?? mongoose.model("User",    UserSchema);
const Student = mongoose.models.Student ?? mongoose.model("Student", StudentSchema);

async function seed() {
  await mongoose.connect(MONGODB_URI, { dbName: "brainware-university" });
  console.log("✅ Connected to MongoDB");

  const salt = await bcrypt.genSalt(12);

  // ── Admin ──────────────────────────────────────────────────
  const adminExists = await User.findOne({ studentCode: "BWU/ADMIN/00/001" });
  if (!adminExists) {
    await User.create({
      studentCode: "BWU/ADMIN/00/001",
      name:     "Super Admin",
      email:    "admin@brainware.edu.in",
      password: await bcrypt.hash("admin@123", salt),
      role:     "admin",
    });
    console.log("✅ Admin created  →  BWU/ADMIN/00/001  /  admin@123");
  } else {
    console.log("ℹ️  Admin already exists — skipped");
  }

  // ── Test Student ───────────────────────────────────────────
  const studentUserExists = await User.findOne({ studentCode: "BWU/BCA/24/359" });

  if (!studentUserExists) {
    const userDoc = await User.create({
      studentCode: "BWU/BCA/24/359",
      name:     "Anirban Banerjee",
      email:    "Anirban@brainware.edu.in",
      password: await bcrypt.hash("student@123", salt),
      role:     "student",
    });

    await Student.create({
      user:        userDoc._id,
      studentCode: "BWU/BCA/24/359",
      firstName:   "Anirban",
      surname:     "Banerjee",
      name:        "Anirban Banerjee",
      campus:      "Barasat",
      universityEmail: "bwubca24359@brainwareuniversity.ac.in",
      batchName:   "BCA-2024-SEC-F (Gr - 2)",
      department:  "Computer Applications",
      course:      "BCA",
      batch:       "2024-2027",
      semester:    2,
      rollNumber:  "BCA24359",
      abcId:       "114182465992",
      nationality: "Indian",
      admissionStatus: "approved",
      totalFee:    60000,
      paidFee:     47500,
      feeDueDate:  new Date("2026-06-30"),
      results: [
        { semester: 1, subject: "Programming in C",      subjectCode: "BCA101", marks: 82, maxMarks: 100, grade: "A",  status: "Pass" },
        { semester: 1, subject: "Mathematics I",          subjectCode: "BCA102", marks: 75, maxMarks: 100, grade: "B+", status: "Pass" },
        { semester: 1, subject: "Digital Electronics",    subjectCode: "BCA103", marks: 68, maxMarks: 100, grade: "B",  status: "Pass" },
        { semester: 1, subject: "English Communication",  subjectCode: "BCA104", marks: 88, maxMarks: 100, grade: "A+", status: "Pass" },
      ],
      sgpa: [
        { semester: 1, sgpa: 7.80, cgpa: 7.80 },
      ],
      attendance: [
        { subjectCode: "BCA201", subject: "Data Structures",         present: 38, total: 45 },
        { subjectCode: "BCA202", subject: "Mathematics II",           present: 40, total: 45 },
        { subjectCode: "BCA203", subject: "Web Technology",           present: 30, total: 45 },
        { subjectCode: "BCA204", subject: "Database Management",      present: 43, total: 45 },
        { subjectCode: "BCA205", subject: "Computer Organisation",    present: 28, total: 45 },
      ],
      activityPoints: [
        { title: "Participated in TechFest 2025", category: "Technical", points: 10, date: new Date("2025-10-15"), verifiedBy: "Dean" },
        { title: "NSS Volunteer",                  category: "Social",    points: 5,  date: new Date("2025-09-01"), verifiedBy: "NSS Coordinator" },
      ],
      lecturePlan: [
        { subjectCode: "BCA201", subject: "Data Structures",      totalTopics: 20, completedTopics: 15, faculty: "Prof. A. Sharma" },
        { subjectCode: "BCA202", subject: "Mathematics II",        totalTopics: 18, completedTopics: 18, faculty: "Prof. B. Das" },
        { subjectCode: "BCA203", subject: "Web Technology",        totalTopics: 22, completedTopics: 12, faculty: "Prof. C. Roy" },
        { subjectCode: "BCA204", subject: "Database Management",   totalTopics: 20, completedTopics: 20, faculty: "Prof. D. Sen" },
        { subjectCode: "BCA205", subject: "Computer Organisation", totalTopics: 16, completedTopics: 10, faculty: "Prof. E. Ghosh" },
      ],
    });
    console.log("✅ Student created →  BWU/BCA/24/359  /  student@123");
  } else {
    // ── update existing student with new fields ──────────────
    await Student.findOneAndUpdate(
      { studentCode: "BWU/BCA/24/359" },
      {
        $set: {
          firstName:   "Anirban",
          surname:     "Banerjee",
          campus:      "Barasat",
          universityEmail: "bwubca24359@brainwareuniversity.ac.in",
          batchName:   "BCA-2024-SEC-F (Gr - 2)",
          abcId:       "114182465992",
          nationality: "Indian",
          totalFee:    60000,
          paidFee:     47500,
          feeDueDate:  new Date("2026-06-30"),
        }
      }
    );
    console.log("✅ Existing student updated with new fields");
  }

  await mongoose.disconnect();
  console.log("\n🎉 Seed complete!");
  console.log("─────────────────────────────────────────");
  console.log("Admin  : BWU/ADMIN/00/001  →  admin@123");
  console.log("Student: BWU/BCA/24/359    →  student@123");
  console.log("─────────────────────────────────────────");
}

seed().catch((err) => {
  console.error("❌ Seed failed:", err);
  process.exit(1);
});
