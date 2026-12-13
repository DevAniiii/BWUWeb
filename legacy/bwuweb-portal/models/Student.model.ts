import mongoose, { Schema, Document, Model } from "mongoose";

export interface IStudent extends Document {
  user: mongoose.Types.ObjectId;
  studentCode: string;

  // ── Basic Info ──────────────────────────────────────────────
  firstName: string;
  middleName?: string;
  surname: string;
  name: string;                     // computed: firstName + surname
  campus: string;
  universityEmail?: string;
  personalEmail?: string;
  mobile1?: string;
  mobile2?: string;
  landline?: string;
  whatsapp?: string;
  bloodGroup?: string;
  height?: string;
  weight?: string;
  dateOfBirth?: Date;
  placeOfBirth?: string;
  religion?: string;
  caste?: string;
  nationality?: string;
  careerGoal?: string;
  majorDisease?: string;
  whyChooseCourse?: string;
  hobbies?: string[];
  otherHobby?: string;
  abcId?: string;
  hostelBorder?: boolean;

  // ── Academic Info ───────────────────────────────────────────
  department: string;
  course: string;
  batch: string;
  batchName?: string;
  semester: number;
  rollNumber: string;
  photo?: string;

  // ── Address ─────────────────────────────────────────────────
  presentAddress?: string;
  presentCity?: string;
  presentArea?: string;
  presentDistrict?: string;
  presentPO?: string;
  presentPS?: string;
  presentState?: string;
  presentPin?: string;
  aadharCard?: string;
  permanentAddress?: string;
  permanentCity?: string;
  permanentDistrict?: string;
  permanentPO?: string;
  permanentPS?: string;
  permanentState?: string;
  permanentPin?: string;
  permanentAadhar?: string;
  fbAccount?: string;

  // ── Qualification ───────────────────────────────────────────
  classX?: {
    institution?: string;
    board?: string;
    otherBoard?: string;
    medium?: string;
    percentage?: number;
    yearOfPassing?: number;
  };
  classXII?: {
    institution?: string;
    board?: string;
    otherBoard?: string;
    medium?: string;
    percentage?: number;
    yearOfPassing?: number;
  };
  graduation?: {
    institution?: string;
    board?: string;
    otherBoard?: string;
    medium?: string;
    percentage?: number;
    yearOfPassing?: number;
  };

  // ── Guardian ────────────────────────────────────────────────
  guardian?: "father" | "mother";
  fatherName?: string;
  fatherMobile?: string;
  fatherLandline?: string;
  fatherEmail?: string;
  fatherProfession?: string;
  motherName?: string;
  motherMobile?: string;
  motherEmail?: string;
  motherProfession?: string;
  noOfBrothers?: number;
  noOfSisters?: number;
  localGuardianName?: string;
  localGuardianContact?: string;
  localGuardianMobile?: string;

  // ── Awards ──────────────────────────────────────────────────
  academicAwards?: string[];
  nonAcademicAwards?: string[];

  // ── Academic Data ───────────────────────────────────────────
  results: {
    semester: number; subject: string; subjectCode: string;
    marks: number; maxMarks: number; grade: string; status: "Pass" | "Fail";
  }[];
  sgpa: { semester: number; sgpa: number; cgpa: number; }[];
  attendance: { subjectCode: string; subject: string; present: number; total: number; }[];
  activityPoints: { title: string; category: string; points: number; date: Date; verifiedBy?: string; }[];
  lecturePlan: { subjectCode: string; subject: string; totalTopics: number; completedTopics: number; faculty: string; }[];
  examForm?: {
    semester: number; submittedAt?: Date;
    status: "not_submitted" | "submitted" | "approved"; subjects: string[];
  };

  // ── Finance ─────────────────────────────────────────────────
  totalFee: number;
  paidFee: number;
  feeDueDate?: Date;

  admissionStatus: "pending" | "approved" | "rejected";
  createdAt: Date;
  updatedAt: Date;
}

const StudentSchema = new Schema<IStudent>({
  user:        { type: Schema.Types.ObjectId, ref: "User", required: true },
  studentCode: { type: String, required: true, uppercase: true, trim: true },

  firstName:  { type: String, required: true, trim: true },
  middleName: { type: String, trim: true },
  surname:    { type: String, required: true, trim: true },
  name:       { type: String, required: true, trim: true },
  campus:     { type: String, default: "Barasat" },
  universityEmail: { type: String, trim: true },
  personalEmail:   { type: String, trim: true },
  mobile1:    { type: String },
  mobile2:    { type: String },
  landline:   { type: String },
  whatsapp:   { type: String },
  bloodGroup: { type: String },
  height:     { type: String },
  weight:     { type: String },
  dateOfBirth:{ type: Date },
  placeOfBirth:{ type: String },
  religion:   { type: String },
  caste:      { type: String },
  nationality:{ type: String, default: "Indian" },
  careerGoal: { type: String },
  majorDisease:{ type: String },
  whyChooseCourse: { type: String },
  hobbies:    [{ type: String }],
  otherHobby: { type: String },
  abcId:      { type: String },
  hostelBorder:{ type: Boolean, default: false },

  department: { type: String, required: true },
  course:     { type: String, required: true },
  batch:      { type: String, required: true },
  batchName:  { type: String },
  semester:   { type: Number, required: true, min: 1, max: 8 },
  rollNumber: { type: String, required: true },
  photo:      { type: String },

  presentAddress:  { type: String },
  presentCity:     { type: String },
  presentArea:     { type: String },
  presentDistrict: { type: String },
  presentPO:       { type: String },
  presentPS:       { type: String },
  presentState:    { type: String },
  presentPin:      { type: String },
  aadharCard:      { type: String },
  permanentAddress:  { type: String },
  permanentCity:     { type: String },
  permanentDistrict: { type: String },
  permanentPO:       { type: String },
  permanentPS:       { type: String },
  permanentState:    { type: String },
  permanentPin:      { type: String },
  permanentAadhar:   { type: String },
  fbAccount:         { type: String },

  classX:   {
    institution: String, board: String, otherBoard: String,
    medium: String, percentage: Number, yearOfPassing: Number,
  },
  classXII: {
    institution: String, board: String, otherBoard: String,
    medium: String, percentage: Number, yearOfPassing: Number,
  },
  graduation: {
    institution: String, board: String, otherBoard: String,
    medium: String, percentage: Number, yearOfPassing: Number,
  },

  guardian:        { type: String, enum: ["father", "mother"] },
  fatherName:      { type: String },
  fatherMobile:    { type: String },
  fatherLandline:  { type: String },
  fatherEmail:     { type: String },
  fatherProfession:{ type: String },
  motherName:      { type: String },
  motherMobile:    { type: String },
  motherEmail:     { type: String },
  motherProfession:{ type: String },
  noOfBrothers:    { type: Number },
  noOfSisters:     { type: Number },
  localGuardianName:    { type: String },
  localGuardianContact: { type: String },
  localGuardianMobile:  { type: String },

  academicAwards:    [{ type: String }],
  nonAcademicAwards: [{ type: String }],

  results: [{
    semester: Number, subject: String, subjectCode: String,
    marks: Number, maxMarks: { type: Number, default: 100 },
    grade: String, status: { type: String, enum: ["Pass","Fail"] },
    _id: false,
  }],
  sgpa: [{ semester: Number, sgpa: Number, cgpa: Number, _id: false }],
  attendance: [{
    subjectCode: String, subject: String,
    present: { type: Number, default: 0 },
    total:   { type: Number, default: 0 },
    _id: false,
  }],
  activityPoints: [{
    title: String, category: String, points: Number,
    date: Date, verifiedBy: String, _id: false,
  }],
  lecturePlan: [{
    subjectCode: String, subject: String,
    totalTopics: { type: Number, default: 0 },
    completedTopics: { type: Number, default: 0 },
    faculty: String, _id: false,
  }],
  examForm: {
    semester: Number, submittedAt: Date,
    status: { type: String, enum: ["not_submitted","submitted","approved"], default: "not_submitted" },
    subjects: [String],
  },

  totalFee:   { type: Number, default: 0 },
  paidFee:    { type: Number, default: 0 },
  feeDueDate: { type: Date },

  admissionStatus: {
    type: String, enum: ["pending","approved","rejected"], default: "pending",
  },
}, { timestamps: true });

StudentSchema.index({ studentCode: 1 });

const Student: Model<IStudent> =
  mongoose.models.Student ?? mongoose.model<IStudent>("Student", StudentSchema);

export default Student;
