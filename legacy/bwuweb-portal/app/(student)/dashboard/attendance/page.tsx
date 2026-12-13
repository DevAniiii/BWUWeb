import { getServerSession } from "next-auth";
import { authOptions } from "@/lib/auth";
import { connectDB } from "@/lib/mongodb";
import Student from "@/models/Student.model";

async function getStudent(studentCode: string) {
  await connectDB();
  return Student.findOne({ studentCode }).lean();
}

function getColor(pct: number) {
  if (pct >= 75) return { text: "#34d399", bg: "#34d39915", border: "#34d39930", track: "#34d399" };
  if (pct >= 60) return { text: "#fbbf24", bg: "#fbbf2415", border: "#fbbf2430", track: "#fbbf24" };
  return              { text: "#f87171", bg: "#f8717115", border: "#f8717130", track: "#f87171" };
}

export default async function AttendancePage() {
  const session = await getServerSession(authOptions);
  const studentCode = (session?.user as any)?.studentCode;

  const student = await getStudent(studentCode) as any;

  // ✅ SAME LOGIC STYLE AS DASHBOARD
  const attendanceRaw = student?.attendance ?? [];

  const attendance = attendanceRaw.map((s: any) => {
    const percent = s.total > 0 ? Math.round((s.present / s.total) * 100) : 0;
    return {
      subject: s.subject,
      code: s.subjectCode,
      present: s.present,
      total: s.total,
      percent,
    };
  });

  const overall = attendance.length > 0
    ? Math.round(attendance.reduce((a: number, s: any) => a + s.percent, 0) / attendance.length)
    : 0;

  return (
    <div className="p-6 lg:p-8 pt-20 lg:pt-8">

      {/* Header */}
      <div className="mb-8">
        <h1 className="text-2xl md:text-3xl font-bold text-white">
          Attendance
        </h1>
        <p className="text-slate-500 text-sm mt-1">
          Subject-wise attendance for current semester
        </p>
      </div>

      {/* Overall */}
      <div className="mb-6 p-6 rounded-xl border border-slate-800 bg-slate-900/50 flex justify-between">
        <div>
          <p className="text-slate-500 text-xs uppercase mb-1">Overall Attendance</p>
          <p
            className="text-4xl font-bold"
            style={{
              color: overall >= 75 ? "#34d399" : overall >= 60 ? "#fbbf24" : "#f87171",
            }}
          >
            {overall}%
          </p>
          <p className="text-slate-600 text-xs mt-1">
            {overall >= 75 ? "✓ Good attendance" : "⚠ Below 75%"}
          </p>
        </div>

        <div className="relative w-20 h-20">
          <svg className="w-20 h-20 -rotate-90" viewBox="0 0 36 36">
            <circle cx="18" cy="18" r="15.9" fill="none" stroke="#1e293b" strokeWidth="3" />
            <circle
              cx="18"
              cy="18"
              r="15.9"
              fill="none"
              stroke={overall >= 75 ? "#34d399" : overall >= 60 ? "#fbbf24" : "#f87171"}
              strokeWidth="3"
              strokeDasharray={`${overall} ${100 - overall}`}
              strokeLinecap="round"
            />
          </svg>
          <span className="absolute inset-0 flex items-center justify-center text-white font-bold">
            {overall}%
          </span>
        </div>
      </div>

      {/* Subjects */}
      <div className="space-y-3">
        {attendance.length > 0 ? (
          attendance.map((s: any, i: number) => {
            const c = getColor(s.percent);
            const absent = s.total - s.present;

            return (
              <div key={i} className="p-5 rounded-xl border border-slate-800 bg-slate-900/50">
                <div className="flex justify-between mb-3">
                  <div>
                    <p className="text-slate-200 text-sm">{s.subject}</p>
                    <p className="text-slate-600 text-xs font-mono">{s.code}</p>
                  </div>

                  <span
                    className="text-sm font-bold px-3 py-1 rounded-full"
                    style={{ color: c.text, background: c.bg, border: `1px solid ${c.border}` }}
                  >
                    {s.percent}%
                  </span>
                </div>

                <div className="h-1.5 bg-slate-800 rounded-full mb-2">
                  <div
                    className="h-full rounded-full"
                    style={{ width: `${s.percent}%`, background: c.track }}
                  />
                </div>

                <div className="flex gap-4 text-xs text-slate-600">
                  <span className="text-green-500">{s.present} present</span>
                  <span className="text-red-500">{absent} absent</span>
                  <span>{s.total} total</span>

                  {s.percent < 75 && (
                    <span className="ml-auto text-amber-500">
                      Need {Math.ceil((0.75 * s.total - s.present) / 0.25)} more
                    </span>
                  )}
                </div>
              </div>
            );
          })
        ) : (
          <div className="text-center text-slate-600 py-10">
            No attendance data found
          </div>
        )}
      </div>
    </div>
  );
}