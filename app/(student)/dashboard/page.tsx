import { getServerSession } from "next-auth";
import { authOptions } from "@/lib/auth";
import { connectDB } from "@/lib/mongodb";
import Student from "@/models/Student.model";
import Link from "next/link";

async function getStudent(studentCode: string) {
  await connectDB();
  return Student.findOne({ studentCode }).lean();
}

export default async function DashboardPage() {
  const session  = await getServerSession(authOptions);
  const studentCode = (session?.user as any)?.studentCode;
  const student  = await getStudent(studentCode) as any;

  // computed values
  const attendance = student?.attendance ?? [];
  const overallAttendance = attendance.length > 0
    ? Math.round(attendance.reduce((a: number, s: any) => a + (s.total > 0 ? (s.present / s.total) * 100 : 0), 0) / attendance.length)
    : 0;

  const latestSGPA = student?.sgpa?.length > 0
    ? [...student.sgpa].sort((a: any, b: any) => b.semester - a.semester)[0]
    : null;

  const pendingFee = (student?.totalFee ?? 0) - (student?.paidFee ?? 0);

  const totalActivityPoints = (student?.activityPoints ?? [])
    .reduce((a: number, p: any) => a + p.points, 0);

  const CARDS = [
    {
      label: "Attendance",
      value: `${overallAttendance}%`,
      sub: "Current semester",
      href: "/dashboard/attendance",
      color: overallAttendance >= 75 ? "#34d399" : overallAttendance >= 60 ? "#fbbf24" : "#f87171",
      icon: <svg className="w-5 h-5 opacity-20" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.5}><path strokeLinecap="round" strokeLinejoin="round" d="M9 5H7a2 2 0 00-2 2v12a2 2 0 002 2h10a2 2 0 002-2V7a2 2 0 00-2-2h-2M9 5a2 2 0 002 2h2a2 2 0 002-2M9 5a2 2 0 012-2h2a2 2 0 012 2m-6 9l2 2 4-4" /></svg>,
    },
    {
      label: "Upcoming Fee",
      value: pendingFee > 0 ? `₹${pendingFee.toLocaleString("en-IN")}` : "Paid ✓",
      sub: student?.feeDueDate ? `Due: ${new Date(student.feeDueDate).toLocaleDateString("en-IN", { day:"2-digit", month:"short", year:"numeric" })}` : "No dues",
      href: "/dashboard/fees",
      color: pendingFee > 0 ? "#f87171" : "#34d399",
      icon: <svg className="w-5 h-5 opacity-20" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.5}><path strokeLinecap="round" strokeLinejoin="round" d="M3 10h18M7 15h1m4 0h1m-7 4h12a3 3 0 003-3V8a3 3 0 00-3-3H6a3 3 0 00-3 3v8a3 3 0 003 3z" /></svg>,
    },
    {
      label: "Activity Points",
      value: totalActivityPoints || "—",
      sub: `${(student?.activityPoints ?? []).length} activities`,
      href: "/dashboard/activity",
      color: "#818cf8",
      icon: <svg className="w-5 h-5 opacity-20" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.5}><path strokeLinecap="round" strokeLinejoin="round" d="M11.049 2.927c.3-.921 1.603-.921 1.902 0l1.519 4.674a1 1 0 00.95.69h4.915c.969 0 1.371 1.24.588 1.81l-3.976 2.888a1 1 0 00-.363 1.118l1.518 4.674c.3.922-.755 1.688-1.538 1.118l-3.976-2.888a1 1 0 00-1.176 0l-3.976 2.888c-.783.57-1.838-.197-1.538-1.118l1.518-4.674a1 1 0 00-.363-1.118l-3.976-2.888c-.784-.57-.38-1.81.588-1.81h4.914a1 1 0 00.951-.69l1.519-4.674z" /></svg>,
    },
    {
      label: "SGPA",
      value: latestSGPA ? latestSGPA.sgpa.toFixed(2) : "—",
      sub: latestSGPA ? `Semester ${latestSGPA.semester} · CGPA ${latestSGPA.cgpa.toFixed(2)}` : "Not published",
      href: "/dashboard/sgpa",
      color: "#38bdf8",
      icon: <svg className="w-5 h-5 opacity-20" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.5}><path strokeLinecap="round" strokeLinejoin="round" d="M13 7h8m0 0v8m0-8l-8 8-4-4-6 6" /></svg>,
    },
  ];

  return (
    <div className="p-6 lg:p-8 pt-20 lg:pt-8">
      {/* greeting */}
      <div className="mb-8">
        <p className="text-slate-500 text-sm font-mono mb-1">
          {new Date().toLocaleDateString("en-IN", { weekday:"long", year:"numeric", month:"long", day:"numeric" })}
        </p>
        <h1 className="text-2xl md:text-3xl font-bold text-white" style={{ fontFamily: "'Syne', sans-serif" }}>
          Welcome back, {session?.user?.name?.split(" ")[0]} 👋
        </h1>
        <p className="text-slate-500 text-sm mt-1" style={{ fontFamily: "'DM Sans', sans-serif" }}>
          {student?.course} · {student?.department} · Semester {student?.semester} · Batch {student?.batch}
        </p>
      </div>

      {/* top stat cards */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4 mb-8">
        {CARDS.map((c, i) => (
          <Link key={i} href={c.href}
            className="relative p-5 rounded-xl border border-slate-800 bg-slate-900/50 overflow-hidden group hover:border-slate-700 transition-all duration-300"
          >
            <div className="absolute top-0 left-0 right-0 h-px" style={{ background: `linear-gradient(to right, ${c.color}60, transparent)` }} />
            <div className="absolute right-4 top-4">{c.icon}</div>
            <p className="text-2xl font-bold mb-1" style={{ color: c.color, fontFamily: "'Syne', sans-serif" }}>{c.value}</p>
            <p className="text-white text-sm font-medium" style={{ fontFamily: "'DM Sans', sans-serif" }}>{c.label}</p>
            <p className="text-slate-600 text-xs mt-0.5" style={{ fontFamily: "'DM Sans', sans-serif" }}>{c.sub}</p>
            <p className="text-slate-600 text-xs mt-2 group-hover:text-slate-400 transition-colors">More info →</p>
          </Link>
        ))}
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        {/* course-wise attendance table */}
        <div className="rounded-xl border border-slate-800 bg-slate-900/50 overflow-hidden">
          <div className="px-6 py-4 border-b border-slate-800 flex items-center justify-between">
            <h2 className="text-white font-semibold flex items-center gap-2" style={{ fontFamily: "'Syne', sans-serif" }}>
              <span className="w-1 h-4 rounded-full bg-cyan-500 inline-block" />
              Course Wise Attendance
            </h2>
            <Link href="/dashboard/attendance" className="text-xs text-cyan-500 hover:text-cyan-300 transition-colors font-mono">
              View all →
            </Link>
          </div>
          {attendance.length > 0 ? (
            <div className="overflow-x-auto">
              <table className="w-full">
                <thead>
                  <tr className="border-b border-slate-800/60">
                    {["Code", "Subject", "Attended", "%"].map((h) => (
                      <th key={h} className="text-left px-4 py-2.5 text-xs text-slate-600 uppercase tracking-wider"
                        style={{ fontFamily: "'DM Sans', sans-serif" }}>{h}</th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {attendance.slice(0, 6).map((s: any, i: number) => {
                    const pct = s.total > 0 ? Math.round((s.present / s.total) * 100) : 0;
                    return (
                      <tr key={i} className="border-b border-slate-800/30 last:border-0 hover:bg-slate-800/30 transition-colors">
                        <td className="px-4 py-2.5 font-mono text-slate-500 text-xs">{s.subjectCode}</td>
                        <td className="px-4 py-2.5 text-slate-300 text-xs" style={{ fontFamily: "'DM Sans', sans-serif" }}>{s.subject}</td>
                        <td className="px-4 py-2.5 font-mono text-slate-400 text-xs">{s.present}/{s.total}</td>
                        <td className="px-4 py-2.5">
                          <span className="text-xs font-mono font-bold"
                            style={{ color: pct >= 75 ? "#34d399" : pct >= 60 ? "#fbbf24" : "#f87171" }}>
                            {pct}%
                          </span>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          ) : (
            <div className="flex items-center justify-center h-32 text-slate-600 text-sm" style={{ fontFamily: "'DM Sans', sans-serif" }}>
              No attendance data yet
            </div>
          )}
        </div>

        {/* latest notices */}
        <div className="rounded-xl border border-slate-800 bg-slate-900/50 overflow-hidden">
          <div className="px-6 py-4 border-b border-slate-800 flex items-center justify-between">
            <h2 className="text-white font-semibold flex items-center gap-2" style={{ fontFamily: "'Syne', sans-serif" }}>
              <span className="w-1 h-4 rounded-full bg-indigo-500 inline-block" />
              Latest Notices
            </h2>
            <Link href="/dashboard/notices" className="text-xs text-cyan-500 hover:text-cyan-300 transition-colors font-mono">
              View all →
            </Link>
          </div>
          <div className="divide-y divide-slate-800/40">
            {[
              { title: "End Semester Exam Schedule Released", tag: "Exam",     date: "20 Mar" },
              { title: "TechFest 2026 Registrations Open",   tag: "Event",    date: "18 Mar" },
              { title: "B.Tech 2026-27 Admissions Open",     tag: "Admission",date: "15 Mar" },
              { title: "Semester 4 Results Published",       tag: "Result",   date: "12 Mar" },
            ].map((n, i) => (
              <div key={i} className="flex items-start gap-3 px-5 py-3.5 hover:bg-slate-800/30 transition-colors cursor-pointer group">
                <span className="w-1.5 h-1.5 rounded-full bg-slate-700 mt-2 flex-shrink-0 group-hover:bg-cyan-500 transition-colors" />
                <div className="flex-1 min-w-0">
                  <p className="text-slate-300 text-xs group-hover:text-white transition-colors truncate"
                    style={{ fontFamily: "'DM Sans', sans-serif" }}>{n.title}</p>
                  <span className="text-[10px] font-mono" style={{
                    color: n.tag === "Exam" ? "#f87171" : n.tag === "Event" ? "#818cf8" : n.tag === "Admission" ? "#38bdf8" : "#34d399"
                  }}>{n.tag}</span>
                </div>
                <span className="text-slate-600 text-xs font-mono flex-shrink-0">{n.date}</span>
              </div>
            ))}
          </div>
        </div>
      </div>

      {/* profile strip */}
      <div className="mt-6 p-5 rounded-xl border border-slate-800 bg-slate-900/50">
        <div className="flex flex-wrap items-center gap-6">
          {[
            { label: "Roll No",    value: student?.rollNumber ?? "—" },
            { label: "Course",     value: student?.course     ?? "—" },
            { label: "Department", value: student?.department ?? "—" },
            { label: "Batch",      value: student?.batch      ?? "—" },
            { label: "Semester",   value: student?.semester   ?? "—" },
            { label: "Status",     value: student?.admissionStatus === "approved" ? "Active" : "Pending" },
          ].map((row, i) => (
            <div key={i}>
              <p className="text-slate-600 text-[10px] uppercase tracking-widest" style={{ fontFamily: "'DM Sans', sans-serif" }}>{row.label}</p>
              <p className="text-slate-200 text-sm font-medium mt-0.5" style={{ fontFamily: "'DM Sans', sans-serif" }}>{row.value}</p>
            </div>
          ))}
          <Link href="/dashboard/profile" className="ml-auto text-xs text-cyan-500 hover:text-cyan-300 transition-colors font-mono">
            View Profile →
          </Link>
        </div>
      </div>
    </div>
  );
}
