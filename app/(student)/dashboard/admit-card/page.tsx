import { getServerSession } from "next-auth";
import { authOptions } from "@/lib/auth";
import { connectDB } from "@/lib/mongodb";
import Student from "@/models/Student.model";

async function getStudent(studentCode: string) {
  await connectDB();
  const s = await Student.findOne({ studentCode }).lean();
  return s ? JSON.parse(JSON.stringify(s)) : null;
}

export default async function AdmitCardPage() {
  const session = await getServerSession(authOptions);
  const studentCode = (session?.user as any)?.studentCode;
  const student = await getStudent(studentCode) as any;
  const examForm = student?.examForm;
  const canDownload = examForm?.status === "approved";

  return (
    <div className="p-6 lg:p-8 pt-20 lg:pt-8">
      <div className="mb-8">
        <h1 className="text-2xl md:text-3xl font-bold text-white" style={{ fontFamily: "'Syne', sans-serif" }}>Admit Card</h1>
        <p className="text-slate-500 text-sm mt-1" style={{ fontFamily: "'DM Sans', sans-serif" }}>
          Semester {student?.semester} End-Term Examination
        </p>
      </div>

      {!canDownload ? (
        <div className="p-6 rounded-xl border border-amber-500/20 bg-amber-500/5 flex items-start gap-4">
          <svg className="w-6 h-6 text-amber-400 flex-shrink-0 mt-0.5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.5}>
            <path strokeLinecap="round" strokeLinejoin="round" d="M12 9v4m0 4h.01M10.29 3.86L1.82 18a2 2 0 001.71 3h16.94a2 2 0 001.71-3L13.71 3.86a2 2 0 00-3.42 0z" />
          </svg>
          <div>
            <p className="text-amber-300 font-semibold" style={{ fontFamily: "'Syne', sans-serif" }}>Admit Card Not Available</p>
            <p className="text-slate-500 text-sm mt-1" style={{ fontFamily: "'DM Sans', sans-serif" }}>
              Your exam form must be approved before you can download your admit card.
              {examForm?.status === "not_submitted" && " Please submit your examination form first."}
              {examForm?.status === "submitted" && " Your form is under review. Please wait for admin approval."}
            </p>
          </div>
        </div>
      ) : (
        <div className="rounded-xl border border-slate-800 bg-slate-900/50 overflow-hidden">
          {/* admit card preview */}
          <div className="p-8 border-b border-slate-800">
            <div className="max-w-2xl mx-auto border border-slate-700 rounded-xl overflow-hidden">
              {/* header */}
              <div className="p-5 text-center" style={{ background: "linear-gradient(135deg, #0ea5e9, #6366f1)" }}>
                <p className="text-white font-bold text-lg" style={{ fontFamily: "'Syne', sans-serif" }}>Brainware University</p>
                <p className="text-white/80 text-xs mt-0.5">Barasat, West Bengal</p>
                <p className="text-white font-semibold text-sm mt-2">ADMIT CARD — End Semester Examination</p>
              </div>
              {/* details */}
              <div className="bg-slate-900 p-6 grid grid-cols-2 gap-4">
                {[
                  { label: "Student Name",  value: student?.name },
                  { label: "Student Code",  value: studentCode },
                  { label: "Course",        value: student?.course },
                  { label: "Department",    value: student?.department },
                  { label: "Semester",      value: `Semester ${student?.semester}` },
                  { label: "Roll Number",   value: student?.rollNumber },
                  { label: "Batch",         value: student?.batch },
                  { label: "Campus",        value: student?.campus ?? "Barasat" },
                ].map((row, i) => (
                  <div key={i}>
                    <p className="text-slate-600 text-[10px] uppercase tracking-widest" style={{ fontFamily: "'DM Sans', sans-serif" }}>{row.label}</p>
                    <p className="text-slate-200 text-sm font-medium mt-0.5" style={{ fontFamily: "'DM Sans', sans-serif" }}>{row.value ?? "—"}</p>
                  </div>
                ))}
              </div>
              <div className="bg-slate-900 px-6 pb-5 border-t border-slate-800">
                <p className="text-slate-600 text-xs text-center" style={{ fontFamily: "'DM Sans', sans-serif" }}>
                  This admit card must be presented at the examination hall along with a valid photo ID.
                </p>
              </div>
            </div>
          </div>
          {/* download button */}
          <div className="p-5 flex justify-center">
            <button className="relative group px-8 py-3 rounded-lg text-sm font-semibold text-white overflow-hidden flex items-center gap-2"
              style={{ fontFamily: "'DM Sans', sans-serif" }}>
              <span className="absolute inset-0 rounded-lg" style={{ background: "linear-gradient(135deg, #0ea5e9, #6366f1)" }} />
              <span className="absolute inset-0 rounded-lg opacity-0 group-hover:opacity-100 transition-opacity"
                style={{ background: "linear-gradient(135deg, #38bdf8, #818cf8)" }} />
              <svg className="relative w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
                <path strokeLinecap="round" strokeLinejoin="round" d="M4 16v1a3 3 0 003 3h10a3 3 0 003-3v-1m-4-4l-4 4m0 0l-4-4m4 4V4" />
              </svg>
              <span className="relative">Download Admit Card</span>
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
