import { getServerSession } from "next-auth";
import { authOptions } from "@/lib/auth";
import { connectDB } from "@/lib/mongodb";
import Student from "@/models/Student.model";

async function getStudent(studentCode: string) {
  await connectDB();
  const s = await Student.findOne({ studentCode }).lean();
  return s ? JSON.parse(JSON.stringify(s)) : null;
}

export default async function LecturePlanPage() {
  const session = await getServerSession(authOptions);
  const studentCode = (session?.user as any)?.studentCode;
  const student = await getStudent(studentCode) as any;
  const plan = student?.lecturePlan ?? [];

  return (
    <div className="p-6 lg:p-8 pt-20 lg:pt-8">
      <div className="mb-8">
        <h1 className="text-2xl md:text-3xl font-bold text-white" style={{ fontFamily: "'Syne', sans-serif" }}>Lecture Plan</h1>
        <p className="text-slate-500 text-sm mt-1" style={{ fontFamily: "'DM Sans', sans-serif" }}>
          Syllabus completion status · Semester {student?.semester}
        </p>
      </div>
      {plan.length === 0 ? (
        <div className="flex flex-col items-center justify-center h-48 border border-slate-800 rounded-xl text-slate-600">
          <p style={{ fontFamily: "'DM Sans', sans-serif" }}>No lecture plan available yet</p>
        </div>
      ) : (
        <div className="space-y-4">
          {plan.map((p: any, i: number) => {
            const pct = p.totalTopics > 0 ? Math.round((p.completedTopics / p.totalTopics) * 100) : 0;
            const color = pct >= 80 ? "#34d399" : pct >= 50 ? "#38bdf8" : "#fbbf24";
            return (
              <div key={i} className="p-5 rounded-xl border border-slate-800 bg-slate-900/50 hover:border-slate-700 transition-all">
                <div className="flex items-start justify-between mb-3">
                  <div>
                    <p className="text-slate-200 text-sm font-medium" style={{ fontFamily: "'DM Sans', sans-serif" }}>{p.subject}</p>
                    <p className="text-slate-600 text-xs font-mono mt-0.5">{p.subjectCode}</p>
                    <p className="text-slate-500 text-xs mt-1" style={{ fontFamily: "'DM Sans', sans-serif" }}>
                      Faculty: {p.faculty}
                    </p>
                  </div>
                  <div className="text-right">
                    <span className="text-sm font-bold px-3 py-1 rounded-full"
                      style={{ color, background: `${color}15`, border: `1px solid ${color}40` }}>
                      {pct}%
                    </span>
                    <p className="text-slate-600 text-xs mt-1 font-mono">{p.completedTopics}/{p.totalTopics} topics</p>
                  </div>
                </div>
                <div className="h-1.5 bg-slate-800 rounded-full overflow-hidden">
                  <div className="h-full rounded-full transition-all duration-700" style={{ width: `${pct}%`, background: color }} />
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
