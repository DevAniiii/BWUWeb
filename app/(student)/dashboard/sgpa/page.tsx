import { getServerSession } from "next-auth";
import { authOptions } from "@/lib/auth";
import { connectDB } from "@/lib/mongodb";
import Student from "@/models/Student.model";

async function getStudent(studentCode: string) {
  await connectDB();
  const s = await Student.findOne({ studentCode }).lean();
  return s ? JSON.parse(JSON.stringify(s)) : null;
}

export default async function SGPAPage() {
  const session = await getServerSession(authOptions);
  const studentCode = (session?.user as any)?.studentCode;
  const student = await getStudent(studentCode) as any;
  const sgpaList = student?.sgpa ?? [];
  const latestCGPA = sgpaList.length > 0 ? [...sgpaList].sort((a: any, b: any) => b.semester - a.semester)[0].cgpa : null;
  const maxSGPA = sgpaList.length > 0 ? Math.max(...sgpaList.map((s: any) => s.sgpa)) : 0;

  return (
    <div className="p-6 lg:p-8 pt-20 lg:pt-8">
      <div className="mb-8">
        <h1 className="text-2xl md:text-3xl font-bold text-white" style={{ fontFamily: "'Syne', sans-serif" }}>SGPA / CGPA</h1>
        <p className="text-slate-500 text-sm mt-1" style={{ fontFamily: "'DM Sans', sans-serif" }}>Semester-wise Grade Point Average</p>
      </div>
      <div className="grid grid-cols-1 md:grid-cols-3 gap-4 mb-8">
        {[
          { label: "Current CGPA",   value: latestCGPA ? latestCGPA.toFixed(2) : "—", color: "#38bdf8" },
          { label: "Best SGPA",      value: maxSGPA    ? maxSGPA.toFixed(2)    : "—", color: "#34d399" },
          { label: "Semesters Done", value: sgpaList.length || "—",                   color: "#818cf8" },
        ].map((c, i) => (
          <div key={i} className="relative p-5 rounded-xl border border-slate-800 bg-slate-900/50 overflow-hidden">
            <div className="absolute top-0 left-0 right-0 h-px" style={{ background: `linear-gradient(to right, ${c.color}60, transparent)` }} />
            <p className="text-slate-500 text-xs uppercase tracking-widest mb-1" style={{ fontFamily: "'DM Sans', sans-serif" }}>{c.label}</p>
            <p className="text-3xl font-bold" style={{ color: c.color, fontFamily: "'Syne', sans-serif" }}>{c.value}</p>
          </div>
        ))}
      </div>
      {sgpaList.length === 0 ? (
        <div className="flex flex-col items-center justify-center h-48 border border-slate-800 rounded-xl text-slate-600">
          <p style={{ fontFamily: "'DM Sans', sans-serif" }}>No SGPA records published yet</p>
        </div>
      ) : (
        <div className="space-y-4">
          {[...sgpaList].sort((a: any, b: any) => b.semester - a.semester).map((s: any, i: number) => {
            const pct = (s.sgpa / 10) * 100;
            const color = s.sgpa >= 8 ? "#34d399" : s.sgpa >= 6 ? "#38bdf8" : s.sgpa >= 5 ? "#fbbf24" : "#f87171";
            return (
              <div key={i} className="p-5 rounded-xl border border-slate-800 bg-slate-900/50 hover:border-slate-700 transition-all">
                <div className="flex items-center justify-between mb-3">
                  <div className="flex items-center gap-3">
                    <div className="w-9 h-9 rounded-lg flex items-center justify-center font-bold text-white text-sm"
                      style={{ background: "linear-gradient(135deg, #0ea5e9, #6366f1)" }}>{s.semester}</div>
                    <div>
                      <p className="text-white font-semibold text-sm" style={{ fontFamily: "'Syne', sans-serif" }}>Semester {s.semester}</p>
                      <p className="text-slate-500 text-xs" style={{ fontFamily: "'DM Sans', sans-serif" }}>CGPA: {s.cgpa.toFixed(2)}</p>
                    </div>
                  </div>
                  <div className="text-right">
                    <p className="text-2xl font-bold" style={{ color, fontFamily: "'Syne', sans-serif" }}>{s.sgpa.toFixed(2)}</p>
                    <p className="text-slate-600 text-xs" style={{ fontFamily: "'DM Sans', sans-serif" }}>SGPA / 10</p>
                  </div>
                </div>
                <div className="h-2 bg-slate-800 rounded-full overflow-hidden">
                  <div className="h-full rounded-full" style={{ width: `${pct}%`, background: `linear-gradient(to right, ${color}80, ${color})` }} />
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
