import { getServerSession } from "next-auth";
import { authOptions } from "@/lib/auth";

// Attendance will be dynamic once Attendance model is built
// For now shows the UI with placeholder data structure
const MOCK_ATTENDANCE = [
  { subject: "Programming in C",     code: "BCA101", present: 38, total: 45, percent: 84 },
  { subject: "Mathematics I",        code: "BCA102", present: 40, total: 45, percent: 89 },
  { subject: "Digital Electronics",  code: "BCA103", present: 30, total: 45, percent: 67 },
  { subject: "English Communication",code: "BCA104", present: 43, total: 45, percent: 96 },
  { subject: "Computer Fundamentals",code: "BCA105", present: 28, total: 45, percent: 62 },
];

function getColor(pct: number) {
  if (pct >= 75) return { text: "#34d399", bg: "#34d39915", border: "#34d39930", track: "#34d399" };
  if (pct >= 60) return { text: "#fbbf24", bg: "#fbbf2415", border: "#fbbf2430", track: "#fbbf24" };
  return              { text: "#f87171", bg: "#f8717115", border: "#f8717130", track: "#f87171" };
}

export default async function AttendancePage() {
  const session = await getServerSession(authOptions);

  const overall = Math.round(
    MOCK_ATTENDANCE.reduce((a, s) => a + s.percent, 0) / MOCK_ATTENDANCE.length
  );

  return (
    <div className="p-6 lg:p-8 pt-20 lg:pt-8">
      <div className="mb-8">
        <h1
          className="text-2xl md:text-3xl font-bold text-white"
          style={{ fontFamily: "'Syne', sans-serif" }}
        >
          Attendance
        </h1>
        <p className="text-slate-500 text-sm mt-1" style={{ fontFamily: "'DM Sans', sans-serif" }}>
          Subject-wise attendance for current semester
        </p>
      </div>

      {/* overall card */}
      <div className="mb-6 p-6 rounded-xl border border-slate-800 bg-slate-900/50 flex items-center justify-between">
        <div>
          <p className="text-slate-500 text-xs uppercase tracking-widest mb-1" style={{ fontFamily: "'DM Sans', sans-serif" }}>
            Overall Attendance
          </p>
          <p
            className="text-4xl font-bold"
            style={{
              fontFamily: "'Syne', sans-serif",
              color: overall >= 75 ? "#34d399" : overall >= 60 ? "#fbbf24" : "#f87171",
            }}
          >
            {overall}%
          </p>
          <p className="text-slate-600 text-xs mt-1" style={{ fontFamily: "'DM Sans', sans-serif" }}>
            {overall >= 75 ? "✓ Meeting minimum requirement" : "⚠ Below 75% minimum requirement"}
          </p>
        </div>
        {/* circular indicator */}
        <div className="relative w-20 h-20">
          <svg className="w-20 h-20 -rotate-90" viewBox="0 0 36 36">
            <circle cx="18" cy="18" r="15.9" fill="none" stroke="#1e293b" strokeWidth="3" />
            <circle
              cx="18" cy="18" r="15.9" fill="none"
              stroke={overall >= 75 ? "#34d399" : overall >= 60 ? "#fbbf24" : "#f87171"}
              strokeWidth="3"
              strokeDasharray={`${overall} ${100 - overall}`}
              strokeLinecap="round"
            />
          </svg>
          <span
            className="absolute inset-0 flex items-center justify-center text-sm font-bold text-white"
            style={{ fontFamily: "'Syne', sans-serif" }}
          >
            {overall}%
          </span>
        </div>
      </div>

      {/* subject cards */}
      <div className="space-y-3">
        {MOCK_ATTENDANCE.map((s, i) => {
          const c = getColor(s.percent);
          const absent = s.total - s.present;
          return (
            <div
              key={i}
              className="p-5 rounded-xl border border-slate-800 bg-slate-900/50 hover:border-slate-700 transition-all duration-200"
            >
              <div className="flex items-start justify-between mb-3">
                <div>
                  <p className="text-slate-200 text-sm font-medium" style={{ fontFamily: "'DM Sans', sans-serif" }}>
                    {s.subject}
                  </p>
                  <p className="text-slate-600 text-xs font-mono mt-0.5">{s.code}</p>
                </div>
                <div className="text-right">
                  <span
                    className="text-sm font-bold px-3 py-1 rounded-full"
                    style={{ color: c.text, background: c.bg, border: `1px solid ${c.border}` }}
                  >
                    {s.percent}%
                  </span>
                </div>
              </div>

              {/* progress bar */}
              <div className="h-1.5 bg-slate-800 rounded-full overflow-hidden mb-2">
                <div
                  className="h-full rounded-full transition-all duration-700"
                  style={{ width: `${s.percent}%`, background: c.track }}
                />
              </div>

              <div className="flex items-center gap-4 text-xs text-slate-600" style={{ fontFamily: "'DM Sans', sans-serif" }}>
                <span className="text-green-500/70">{s.present} present</span>
                <span className="text-red-500/70">{absent} absent</span>
                <span>{s.total} total classes</span>
                {s.percent < 75 && (
                  <span className="text-amber-500/80 ml-auto">
                    Need {Math.ceil((0.75 * s.total - s.present) / 0.25)} more classes
                  </span>
                )}
              </div>
            </div>
          );
        })}
      </div>

      <p className="text-slate-700 text-xs text-center mt-6" style={{ fontFamily: "'DM Sans', sans-serif" }}>
        * Attendance data is updated by faculty. Contact admin for discrepancies.
      </p>
    </div>
  );
}
