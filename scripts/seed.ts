/**
 * Run: npx tsx scripts/seed.ts
 */
import mongoose from "mongoose";
import bcrypt from "bcryptjs";
import * as dotenv from "dotenv";

dotenv.config({ path: ".env.local" });

const MONGODB_URI = process.env.MONGODB_URI!;
if (!MONGODB_URI) {
  console.error("❌ MONGODB_URI not found");
  process.exit(1);
}

const UserSchema = new mongoose.Schema({
  studentCode: { type: String, required: true, unique: true, uppercase: true },
  name: { type: String, required: true },
  email: { type: String },
  password: { type: String, required: true },
  role: { type: String, enum: ["student"], default: "student" },
  isActive: { type: Boolean, default: true },
}, { timestamps: true });

const StudentSchema = new mongoose.Schema({
  user: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true },
  studentCode: String,
  name: String,
  universityEmail: String,
  department: String,
  course: String,
  batch: String,
  semester: Number,
  rollNumber: String,

  // 🔥 NEW FIELDS
  sgpa: [],
  results: [],
  attendance: [],
  activityPoints: [],
  lecturePlan: [],
  totalFee: Number,
  paidFee: Number,
  feeDueDate: Date,

}, { timestamps: true });

const User = mongoose.models.User ?? mongoose.model("User", UserSchema);
const Student = mongoose.models.Student ?? mongoose.model("Student", StudentSchema);

// ---------- HELPERS ----------
const subjects = [
  { name: "Object Oriented Programming in JAVA Lab", code: "BCA49108" },
  { name: "PHP and MySQL Lab", code: "BCA49109" },
  { name: "Operating System", code: "BCA40110" },
  { name: "Aptitude", code: "APT-401" },
  { name: "Data Warehousing and Data Mining", code: "BCA40204" },
  { name: "Full-stack Development-I", code: "BCA47111(T)" },
  { name: "Object Oriented Programming in JAVA", code: "BCA40107" },
  { name: "Communicative English Lab", code: "AEC09001" },
  { name: "Basic AI Tools & Applications", code: "6BWUVAC01" },
];

function rand(min: number, max: number) {
  return Math.floor(Math.random() * (max - min + 1)) + min;
}

function sgpaGen() {
  return +(6 + Math.random() * 3.5).toFixed(2);
}

function grade(m: number) {
  if (m >= 90) return "A+";
  if (m >= 80) return "A";
  if (m >= 70) return "B+";
  if (m >= 60) return "B";
  if (m >= 50) return "C";
  return "F";
}

function resultsGen() {
  return  [
  { subject: "Object Oriented Programming in JAVA Lab", code: "BCA49108" },
  { subject: "PHP and MySQL Lab", code: "BCA49109" },
  { subject: "Operating System", code: "BCA40110" },
  { subject: "Aptitude", code: "APT-401" },
  { subject: "Data Warehousing and Data Mining", code: "BCA40204" },
  { subject: "Full-stack Development-I", code: "BCA47111(T)" },
  { subject: "Object Oriented Programming in JAVA", code: "BCA40107" },
  { subject: "Communicative English Lab", code: "AEC09001" },
  { subject: "Basic AI Tools & Applications", code: "6BWUVAC01" }
].map((s) => {
    const marks = rand(55, 95);
    return {
      semester: 1,
      subject: s.subject,
      subjectCode: s.code,
      marks,
      maxMarks: 100,
      grade: grade(marks),
      status: "Pass",
    };
  });
}

function attendanceGen() {
  return subjects.map((s) => {
    const total = rand(40, 90);
    const present = rand(Math.floor(total * 0.6), total);

    return {
      subjectCode: s.code,
      subject: s.name,
      present,
      total,
    };
  });
}

function activityGen() {
  return [
    {
      title: "Tech Fest Participation",
      category: "Technical",
      points: rand(5, 15),
      date: new Date("2025-10-10"),
      verifiedBy: "Dean of Student Walfare",
    },
    {
      title: "NSS Volunteer",
      category: "Social",
      points: rand(3, 10),
      date: new Date("2025-09-01"),
      verifiedBy: "Coordinator",
    },
  ];
}

function lectureGen() {
  const facultyMap: Record<string, string> = {
    "BCA49108": "Mr. Souvik Maitra",                 
    "BCA49109": "Mr. Gourab Dutta / Ms. Abhipsa Guha / Mr. Souvik Maitra", 
    "BCA40110": "Mr. Arpan Kisore Sarbadhikari",    
    "APT-401": "Ms. Namrata Banerjee",             
    "BCA40204": "Dr. S. Senthil Kumar",            
    "BCA47111(T)": "Ms. Pritha Chakraborty",        
    "BCA40107": "Mr. Souvik Maitra",               
    "AEC09001": "Ms. Sayani Chatterjee",           
    "6BWUVAC01": "Mr. Uttaran Chowdhury",           
  };

  return subjects.map((s) => ({
    subjectCode: s.code,
    subject: s.name,
    totalTopics: rand(18, 22),
    completedTopics: rand(10, 20),

    // 🔥 REAL PROFESSOR
    faculty: facultyMap[s.code] || "Faculty Not Assigned",
  }));
}
// ---------- MAIN ----------
async function seed() {
  await mongoose.connect(MONGODB_URI, { dbName: "brainware-university" });
  console.log("✅ Connected to MongoDB");

  const salt = await bcrypt.genSalt(10);

  const students = [
    ["BWU/BCA/24/359","Anirban Banerjee"],
    ["BWU/BCA/24/307","Nilay Bhattacharya"],
    ["BWU/BCA/24/312","Samarpan Kumar Das"],
    ["BWU/BCA/24/303","Rohit Sarkar"],
    ["BWU/BCA/24/305","Jit Mistri"],
    ["BWU/BCA/24/301","Shreya Das"],
    ["BWU/BCA/24/302","Sangita Tung"],
    ["BWU/BCA/24/304","Dipasha Haldar"],
    ["BWU/BCA/24/306","Sourav Pal"],
    ["BWU/BCA/24/309","Surajit Singha"],
    ["BWU/BCA/24/310","Sayandutta"],
    ["BWU/BCA/24/311","Titli Biswas"],
    ["BWU/BCA/24/317","Subhradeep Paul"],
    ["BWU/BCA/24/318","Rakesh Bangal"],
    ["BWU/BCA/24/320","Sabuj Gaitait"],
    ["BWU/BCA/24/321","Swastik Singha"],
    ["BWU/BCA/24/322","Arnab Kumar Maity"],
    ["BWU/BCA/24/323","Ankita Shaw"],
    ["BWU/BCA/24/324","Priya Saha"],
    ["BWU/BCA/24/325","Subhrajit Maity"],
    ["BWU/BCA/24/327","Rajibul Hoque"],
    ["BWU/BCA/24/328","Dipanjan Paul"],
    ["BWU/BCA/24/329","Sneha Barman"],
    ["BWU/BCA/24/330","Sujay Paul"],
    ["BWU/BCA/24/334","Ayan Dutta"],
    ["BWU/BCA/24/336","Milan Chanda"],
    ["BWU/BCA/24/337","Sourav Maji"],
    ["BWU/BCA/24/338","Rishabh Ekka"],
    ["BWU/BCA/24/339","Suman Panigrahi"],
    ["BWU/BCA/24/340","Rajib Ghosh"],
    ["BWU/BCA/24/343","Arko Jana"],
    ["BWU/BCA/24/344","Panit Pramanick"],
    ["BWU/BCA/24/346","Shreya Bera"],
    ["BWU/BCA/24/347","Arpana Seth"],
    ["BWU/BCA/24/348","Tejash Kolay"],
    ["BWU/BCA/24/349","Jasmin Parvin"],
    ["BWU/BCA/24/350","Subhadip Chakraborty"],
    ["BWU/BCA/24/353","Indradeep Paul"],
    ["BWU/BCA/24/354","Jharna Panja"],
    ["BWU/BCA/24/355","Avisikta Saha"],
    ["BWU/BCA/24/357","Sneha Pramanik"],
    ["BWU/BCA/24/358","Uma Acharya"],
    ["BWU/BCA/24/360","Tirtha Biswas"],
    ["BWU/BCA/24/474","Sayantan Samanta"],
    ["BWU/BCA/24/476","Aritra Saha"],
    ["BWU/BCA/24/477","Ankit Pal"],
    ["BWU/BCA/24/484","Supriya Dey Roy"],
    ["BWU/BCA/24/486","Debanjan Saha"],
    ["BWU/BCA/24/499","Plaban Sarkar"],
    ["BWU/BCA/24/507","Sagar Nona"],
  ];

  for (const [code, name] of students) {
    const exists = await User.findOne({ studentCode: code });
    if (exists) {
      console.log(`ℹ️ Skipped ${code}`);
      continue;
    }

    const roll = code.split("/").pop();
    const email = `bwubca24${roll}@brainwareuniversity.ac.in`;

    const userDoc = await User.create({
      studentCode: code,
      name,
      email,
      password: await bcrypt.hash("student@123", salt), // ✅ SAFE
      role: "student",
    });

    const sg = sgpaGen();
    const totalFee = 60000;
    const paidFee = rand(30000, 60000);

    await Student.create({
      user: userDoc._id,
      studentCode: code,
      name,
      universityEmail: email,
      department: "Computer Applications",
      course: "BCA",
      batch: "2024-2027",
      semester: 4,
      rollNumber: `BCA24${roll}`,

      // 🔥 NEW DATA
      sgpa: [{ semester: 3, sgpa: sg, cgpa: sg }],
      results: resultsGen(),
      attendance: attendanceGen(),
      activityPoints: activityGen(),
      lecturePlan: lectureGen(),

      totalFee,
      paidFee,
      feeDueDate: new Date("2026-06-30"),
    });

    console.log(`✅ Added ${code}`);
  }

  await mongoose.disconnect();
  console.log("🎉 Seeding completed!");
}

seed().catch((err) => {
  console.error("❌ Seed failed:", err);
  process.exit(1);
});