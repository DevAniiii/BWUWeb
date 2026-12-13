import { getServerSession } from "next-auth";
import { authOptions } from "@/lib/auth";
import { connectDB } from "@/lib/mongodb";
import Student from "@/models/Student.model";

async function getStudent(studentCode: string) {
  await connectDB();
  const s = await Student.findOne({ studentCode }).lean();
  return s ? JSON.parse(JSON.stringify(s)) : null;
}

export default async function ExamFormPage() {
  const session = await getServerSession(authOptions);
  const studentCode = (session?.user as any)?.studentCode;
  const student = await getStudent(studentCode) as any;
  const examForm = student?.examForm;
  const status = examForm?.status ?? "not_submitted";

  const STATUS_MAP: Record<string, { label: string; color: string; bg: string; border: string }> = {
    not_submitted: { label: "Not Submitted", color: "#f87171", bg: "#f8717115", border: "#f8717140" },
    submitted:     { label: "Submitted",     color: "#fbbf24", bg: "#fbbf2415", border: "#fbbf2440" },
    approved:      { label: "Approved",      color: "#34d399", bg: "#34d39915", border: "#34d39940" },
  };
  const st = STATUS_MAP[status];

  return (
    <div className="p-6 lg:p-8 pt-20 lg:pt-8">
      <div className="mb-8">
        <h1 className="text-2xl md:text-3xl font-bold text-white" style={{ fontFamily: "'Syne', sans-serif" }}>Examination Form</h1>
        <p className="text-slate-500 text-sm mt-1" style={{ fontFamily: "'DM Sans', sans-serif" }}>
          Semester {student?.semester} End-Term Examination
        </p>
      </div>

      {/* status card */}
      <div className="mb-6 p-5 rounded-xl border border-slate-800 bg-slate-900/50 flex items-center justify-between">
        <div>
          <p className="text-slate-500 text-xs uppercase tracking-widest mb-1" style={{ fontFamily: "'DM Sans', sans-serif" }}>Form Status</p>
          <span className="text-sm font-semibold px-3 py-1 rounded-full"
            style={{ color: st.color, background: st.bg, border: `1px solid ${st.border}` }}>
            {st.label}
          </span>
          {examForm?.submittedAt && (
            <p className="text-slate-600 text-xs mt-2" style={{ fontFamily: "'DM Sans', sans-serif" }}>
              Submitted: {new Date(examForm.submittedAt).toLocaleDateString("en-IN", { day: "2-digit", month: "long", year: "numeric" })}
            </p>
          )}
        </div>
        <div className="w-14 h-14 rounded-xl flex items-center justify-center" style={{ background: `${st.color}15` }}>
          <svg className="w-7 h-7" fill="none" viewBox="0 0 24 24" stroke={st.color} strokeWidth={1.5}>
            <path strokeLinecap="round" strokeLinejoin="round" d="M9 12h6m-6 4h6m2 5H7a2 2 0 01-2-2V5a2 2 0 012-2h5.586a1 1 0 01.707.293l5.414 5.414a1 1 0 01.293.707V19a2 2 0 01-2 2z" />
          </svg>
        </div>
      </div>

      {/* subjects */}
      <div className="rounded-xl border border-slate-800 bg-slate-900/50 overflow-hidden mb-6">
        <div className="px-6 py-4 border-b border-slate-800">
          <h2 className="text-white font-semibold" style={{ fontFamily: "'Syne', sans-serif" }}>Subjects for Examination</h2>
        </div>
        {examForm?.subjects?.length > 0 ? (
          <div className="divide-y divide-slate-800/60">
            {examForm.subjects.map((sub: string, i: number) => (
              <div key={i} className="flex items-center gap-3 px-6 py-3.5">
                <span className="w-6 h-6 rounded-md bg-slate-800 flex items-center justify-center text-xs text-slate-400 font-mono">{i + 1}</span>
                <span className="text-slate-300 text-sm" style={{ fontFamily: "'DM Sans', sans-serif" }}>{sub}</span>
              </div>
            ))}
          </div>
        ) : (
          <div className="px-6 py-8 text-center text-slate-600 text-sm" style={{ fontFamily: "'DM Sans', sans-serif" }}>
            Subjects will be listed once the exam form opens
          </div>
        )}
      </div>

      {/* submit button */}
      {status === "not_submitted" && (
        <div className="p-5 rounded-xl border border-cyan-500/20 bg-cyan-500/5">
          <p className="text-white font-semibold mb-1" style={{ fontFamily: "'Syne', sans-serif" }}>Submit Examination Form</p>
          <p className="text-slate-500 text-xs mb-4" style={{ fontFamily: "'DM Sans', sans-serif" }}>
            Please verify your details before submitting. Once submitted, contact admin for changes.
          </p>
          <button className="relative group px-6 py-2.5 rounded-lg text-sm font-semibold text-white overflow-hidden"
            style={{ fontFamily: "'DM Sans', sans-serif" }}>
            <span className="absolute inset-0 rounded-lg" style={{ background: "linear-gradient(135deg, #0ea5e9, #6366f1)" }} />
            <span className="relative">Submit Form</span>
          </button>
        </div>
      )}
    </div>
  );
}
