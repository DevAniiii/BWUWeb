import { getServerSession } from "next-auth";
import { authOptions } from "@/lib/auth";
import { connectDB } from "@/lib/mongodb";
import Student from "@/models/Student.model";

async function getStudent(studentCode: string) {
  await connectDB();
  return Student.findOne({ studentCode }).lean();
}

export default async function ResultsPage() {
  const session = await getServerSession(authOptions);
  const studentCode = (session?.user as any)?.studentCode;
  const student = await getStudent(studentCode) as any;

  // group results by semester
  const bySemester: Record<number, any[]> = {};
  (student?.results ?? []).forEach((r: any) => {
    if (!bySemester[r.semester]) bySemester[r.semester] = [];
    bySemester[r.semester].push(r);
  });
  const semesters = Object.keys(bySemester).map(Number).sort((a, b) => b - a);

  const gradeColor = (g: string) => {
    if (["A+", "O"].includes(g))  return { color: "#34d399", bg: "#34d39915", border: "#34d39940" };
    if (["A"].includes(g))        return { color: "#38bdf8", bg: "#38bdf815", border: "#38bdf840" };
    if (["B+", "B"].includes(g))  return { color: "#818cf8", bg: "#818cf815", border: "#818cf840" };
    if (["C"].includes(g))        return { color: "#fbbf24", bg: "#fbbf2415", border: "#fbbf2440" };
    return                               { color: "#f87171", bg: "#f8717115", border: "#f8717140" };
  };

  return (
    <div className="p-6 lg:p-8 pt-20 lg:pt-8">
      <div className="mb-8">
        <h1
          className="text-2xl md:text-3xl font-bold text-white"
          style={{ fontFamily: "'Syne', sans-serif" }}
        >
          Results
        </h1>
        <p className="text-slate-500 text-sm mt-1" style={{ fontFamily: "'DM Sans', sans-serif" }}>
          Semester-wise marks and grades
        </p>
      </div>

      {semesters.length === 0 ? (
        <div className="flex flex-col items-center justify-center h-64 text-slate-600 border border-slate-800 rounded-xl">
          <svg className="w-10 h-10 mb-3 opacity-30" fill="none" viewBox="0 0 24 24" stroke="currentColor">
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.5} d="M9 19v-6a2 2 0 00-2-2H5a2 2 0 00-2 2v6a2 2 0 002 2h2a2 2 0 002-2zm0 0V9a2 2 0 012-2h2a2 2 0 012 2v10m-6 0a2 2 0 002 2h2a2 2 0 002-2m0 0V5a2 2 0 012-2h2a2 2 0 012 2v14a2 2 0 01-2 2h-2a2 2 0 01-2-2z" />
          </svg>
          <p style={{ fontFamily: "'DM Sans', sans-serif" }}>No results published yet</p>
        </div>
      ) : (
        <div className="space-y-6">
          {semesters.map((sem) => {
            const results = bySemester[sem];
            const semAvg = Math.round(results.reduce((a: number, r: any) => a + (r.marks / r.maxMarks) * 100, 0) / results.length);
            const allPassed = results.every((r: any) => r.status === "Pass");
            return (
              <div key={sem} className="rounded-xl border border-slate-800 bg-slate-900/50 overflow-hidden">
                {/* semester header */}
                <div className="flex items-center justify-between px-6 py-4 border-b border-slate-800 bg-slate-900/80">
                  <div className="flex items-center gap-3">
                    <span
                      className="w-8 h-8 rounded-lg flex items-center justify-center text-sm font-bold text-white"
                      style={{ background: "linear-gradient(135deg, #0ea5e9, #6366f1)" }}
                    >
                      {sem}
                    </span>
                    <div>
                      <p className="text-white font-semibold text-sm" style={{ fontFamily: "'Syne', sans-serif" }}>
                        Semester {sem}
                      </p>
                      <p className="text-slate-500 text-xs" style={{ fontFamily: "'DM Sans', sans-serif" }}>
                        {results.length} subjects · Avg {semAvg}%
                      </p>
                    </div>
                  </div>
                  <span
                    className="text-xs font-semibold px-3 py-1 rounded-full"
                    style={{
                      color: allPassed ? "#34d399" : "#f87171",
                      background: allPassed ? "#34d39915" : "#f8717115",
                      border: `1px solid ${allPassed ? "#34d39940" : "#f8717140"}`,
                    }}
                  >
                    {allPassed ? "Passed" : "Has Backlogs"}
                  </span>
                </div>

                {/* results table */}
                <div className="overflow-x-auto">
                  <table className="w-full">
                    <thead>
                      <tr className="border-b border-slate-800/60">
                        {["Subject", "Code", "Marks", "Grade", "Status"].map((h) => (
                          <th
                            key={h}
                            className="text-left px-6 py-3 text-xs text-slate-600 uppercase tracking-wider"
                            style={{ fontFamily: "'DM Sans', sans-serif" }}
                          >
                            {h}
                          </th>
                        ))}
                      </tr>
                    </thead>
                    <tbody>
                      {results.map((r: any, i: number) => {
                        const gc = gradeColor(r.grade);
                        const pct = Math.round((r.marks / r.maxMarks) * 100);
                        return (
                          <tr
                            key={i}
                            className="border-b border-slate-800/30 last:border-0 hover:bg-slate-800/30 transition-colors"
                          >
                            <td className="px-6 py-3.5">
                              <p className="text-slate-200 text-sm" style={{ fontFamily: "'DM Sans', sans-serif" }}>
                                {r.subject}
                              </p>
                              {/* progress bar */}
                              <div className="mt-1.5 h-1 w-32 bg-slate-800 rounded-full overflow-hidden">
                                <div
                                  className="h-full rounded-full transition-all duration-500"
                                  style={{
                                    width: `${pct}%`,
                                    background: pct >= 75 ? "#34d399" : pct >= 50 ? "#818cf8" : "#f87171",
                                  }}
                                />
                              </div>
                            </td>
                            <td className="px-6 py-3.5 font-mono text-slate-500 text-xs">{r.subjectCode}</td>
                            <td className="px-6 py-3.5 font-mono text-slate-300 text-sm">
                              {r.marks}
                              <span className="text-slate-600">/{r.maxMarks}</span>
                            </td>
                            <td className="px-6 py-3.5">
                              <span
                                className="text-xs font-bold px-2.5 py-1 rounded"
                                style={{ color: gc.color, background: gc.bg, border: `1px solid ${gc.border}` }}
                              >
                                {r.grade}
                              </span>
                            </td>
                            <td className="px-6 py-3.5">
                              <span
                                className="text-xs px-2.5 py-1 rounded-full"
                                style={{
                                  color: r.status === "Pass" ? "#34d399" : "#f87171",
                                  background: r.status === "Pass" ? "#34d39915" : "#f8717115",
                                }}
                              >
                                {r.status}
                              </span>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
