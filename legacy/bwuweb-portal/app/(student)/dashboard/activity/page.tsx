import { getServerSession } from "next-auth";
import { authOptions } from "@/lib/auth";
import { connectDB } from "@/lib/mongodb";
import Student from "@/models/Student.model";

async function getStudent(studentCode: string) {
  await connectDB();
  const s = await Student.findOne({ studentCode }).lean();
  return s ? JSON.parse(JSON.stringify(s)) : null;
}

const CAT_COLOR: Record<string, string> = {
  Technical: "#38bdf8", Social: "#34d399", Cultural: "#818cf8",
  Sports: "#fbbf24", Academic: "#f87171", Other: "#94a3b8",
};

export default async function ActivityPage() {
  const session = await getServerSession(authOptions);
  const studentCode = (session?.user as any)?.studentCode;
  const student = await getStudent(studentCode) as any;
  const activities = student?.activityPoints ?? [];
  const totalPoints = activities.reduce((a: number, p: any) => a + p.points, 0);

  return (
    <div className="p-6 lg:p-8 pt-20 lg:pt-8">
      <div className="mb-8">
        <h1 className="text-2xl md:text-3xl font-bold text-white" style={{ fontFamily: "'Syne', sans-serif" }}>Activity Points</h1>
        <p className="text-slate-500 text-sm mt-1" style={{ fontFamily: "'DM Sans', sans-serif" }}>Co-curricular and extra-curricular activities</p>
      </div>
      <div className="grid grid-cols-1 md:grid-cols-2 gap-4 mb-8">
        <div className="relative p-5 rounded-xl border border-slate-800 bg-slate-900/50 overflow-hidden">
          <div className="absolute top-0 left-0 right-0 h-px" style={{ background: "linear-gradient(to right, #818cf860, transparent)" }} />
          <p className="text-slate-500 text-xs uppercase tracking-widest mb-1" style={{ fontFamily: "'DM Sans', sans-serif" }}>Total Points</p>
          <p className="text-3xl font-bold text-indigo-400" style={{ fontFamily: "'Syne', sans-serif" }}>{totalPoints}</p>
        </div>
        <div className="relative p-5 rounded-xl border border-slate-800 bg-slate-900/50 overflow-hidden">
          <div className="absolute top-0 left-0 right-0 h-px" style={{ background: "linear-gradient(to right, #34d39960, transparent)" }} />
          <p className="text-slate-500 text-xs uppercase tracking-widest mb-1" style={{ fontFamily: "'DM Sans', sans-serif" }}>Activities</p>
          <p className="text-3xl font-bold text-green-400" style={{ fontFamily: "'Syne', sans-serif" }}>{activities.length}</p>
        </div>
      </div>
      {activities.length === 0 ? (
        <div className="flex flex-col items-center justify-center h-48 border border-slate-800 rounded-xl text-slate-600">
          <p style={{ fontFamily: "'DM Sans', sans-serif" }}>No activity points recorded yet</p>
        </div>
      ) : (
        <div className="rounded-xl border border-slate-800 bg-slate-900/50 overflow-hidden">
          <div className="px-6 py-4 border-b border-slate-800">
            <h2 className="text-white font-semibold" style={{ fontFamily: "'Syne', sans-serif" }}>Activity Log</h2>
          </div>
          <div className="divide-y divide-slate-800/60">
            {activities.map((a: any, i: number) => {
              const color = CAT_COLOR[a.category] ?? "#94a3b8";
              return (
                <div key={i} className="flex items-start justify-between px-6 py-4 hover:bg-slate-800/30 transition-colors">
                  <div className="flex items-start gap-3">
                    <span className="text-[10px] font-mono font-bold px-2 py-0.5 rounded mt-0.5 flex-shrink-0"
                      style={{ color, background: `${color}18`, border: `1px solid ${color}40` }}>
                      {a.category}
                    </span>
                    <div>
                      <p className="text-slate-200 text-sm" style={{ fontFamily: "'DM Sans', sans-serif" }}>{a.title}</p>
                      {a.verifiedBy && (
                        <p className="text-slate-600 text-xs mt-0.5" style={{ fontFamily: "'DM Sans', sans-serif" }}>
                          Verified by: {a.verifiedBy}
                        </p>
                      )}
                    </div>
                  </div>
                  <div className="text-right flex-shrink-0 ml-4">
                    <p className="text-indigo-400 font-bold font-mono">+{a.points}</p>
                    <p className="text-slate-600 text-xs font-mono">
                      {new Date(a.date).toLocaleDateString("en-IN", { day: "2-digit", month: "short", year: "numeric" })}
                    </p>
                  </div>
                </div>
              );
            })}
          </div>
          <div className="px-6 py-3 bg-slate-900/80 border-t border-slate-800 flex justify-between">
            <span className="text-slate-500 text-sm" style={{ fontFamily: "'DM Sans', sans-serif" }}>Total</span>
            <span className="text-indigo-400 font-bold font-mono">{totalPoints} pts</span>
          </div>
        </div>
      )}
    </div>
  );
}
