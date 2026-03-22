import { getServerSession } from "next-auth";
import { authOptions } from "@/lib/auth";
import { connectDB } from "@/lib/mongodb";
import Student from "@/models/Student.model";

async function getStudent(studentCode: string) {
  await connectDB();
  return Student.findOne({ studentCode }).lean();
}

// Mock fee data — replace with Fee model when built
const FEE_STRUCTURE = [
  { label: "Tuition Fee",      amount: 45000, paid: true,  due: null },
  { label: "Exam Fee",         amount: 2500,  paid: true,  due: null },
  { label: "Library Fee",      amount: 1500,  paid: false, due: "2026-04-15" },
  { label: "Development Fee",  amount: 5000,  paid: false, due: "2026-04-30" },
  { label: "Lab Fee",          amount: 3000,  paid: false, due: "2026-04-30" },
];

export default async function FeesPage() {
  const session = await getServerSession(authOptions);
  const studentCode = (session?.user as any)?.studentCode;
  const student = await getStudent(studentCode) as any;

  const totalFee   = FEE_STRUCTURE.reduce((a, f) => a + f.amount, 0);
  const paidFee    = FEE_STRUCTURE.filter((f) => f.paid).reduce((a, f) => a + f.amount, 0);
  const pendingFee = totalFee - paidFee;
  const paidPct    = Math.round((paidFee / totalFee) * 100);

  return (
    <div className="p-6 lg:p-8 pt-20 lg:pt-8">
      <div className="mb-8">
        <h1 className="text-2xl md:text-3xl font-bold text-white" style={{ fontFamily: "'Syne', sans-serif" }}>
          Fee Payment
        </h1>
        <p className="text-slate-500 text-sm mt-1" style={{ fontFamily: "'DM Sans', sans-serif" }}>
          {student?.batch ?? ""} · Semester {student?.semester ?? ""}
        </p>
      </div>

      {/* summary cards */}
      <div className="grid grid-cols-1 md:grid-cols-3 gap-4 mb-8">
        {[
          { label: "Total Fee",   value: `₹${totalFee.toLocaleString("en-IN")}`,   color: "#94a3b8" },
          { label: "Paid",        value: `₹${paidFee.toLocaleString("en-IN")}`,    color: "#34d399" },
          { label: "Pending",     value: `₹${pendingFee.toLocaleString("en-IN")}`, color: pendingFee > 0 ? "#f87171" : "#34d399" },
        ].map((s, i) => (
          <div key={i} className="relative p-5 rounded-xl border border-slate-800 bg-slate-900/50 overflow-hidden">
            <div className="absolute top-0 left-0 right-0 h-px" style={{ background: `linear-gradient(to right, ${s.color}60, transparent)` }} />
            <p className="text-slate-500 text-xs uppercase tracking-widest mb-1" style={{ fontFamily: "'DM Sans', sans-serif" }}>{s.label}</p>
            <p className="text-2xl font-bold" style={{ color: s.color, fontFamily: "'Syne', sans-serif" }}>{s.value}</p>
          </div>
        ))}
      </div>

      {/* progress bar */}
      <div className="mb-8 p-5 rounded-xl border border-slate-800 bg-slate-900/50">
        <div className="flex justify-between items-center mb-3">
          <span className="text-slate-400 text-sm" style={{ fontFamily: "'DM Sans', sans-serif" }}>Payment Progress</span>
          <span className="text-cyan-400 text-sm font-mono">{paidPct}% paid</span>
        </div>
        <div className="h-2 bg-slate-800 rounded-full overflow-hidden">
          <div
            className="h-full rounded-full transition-all duration-700"
            style={{ width: `${paidPct}%`, background: "linear-gradient(to right, #0ea5e9, #6366f1)" }}
          />
        </div>
      </div>

      {/* fee breakdown */}
      <div className="rounded-xl border border-slate-800 bg-slate-900/50 overflow-hidden mb-6">
        <div className="px-6 py-4 border-b border-slate-800">
          <h2 className="text-white font-semibold" style={{ fontFamily: "'Syne', sans-serif" }}>Fee Breakdown</h2>
        </div>
        <div className="divide-y divide-slate-800/60">
          {FEE_STRUCTURE.map((f, i) => (
            <div key={i} className="flex items-center justify-between px-6 py-4 hover:bg-slate-800/30 transition-colors">
              <div>
                <p className="text-slate-200 text-sm" style={{ fontFamily: "'DM Sans', sans-serif" }}>{f.label}</p>
                {!f.paid && f.due && (
                  <p className="text-slate-600 text-xs mt-0.5" style={{ fontFamily: "'DM Sans', sans-serif" }}>
                    Due: {new Date(f.due).toLocaleDateString("en-IN", { day: "2-digit", month: "short", year: "numeric" })}
                  </p>
                )}
              </div>
              <div className="flex items-center gap-4">
                <span className="text-slate-300 font-mono text-sm">₹{f.amount.toLocaleString("en-IN")}</span>
                <span
                  className="text-xs px-2.5 py-1 rounded-full font-medium"
                  style={{
                    color: f.paid ? "#34d399" : "#f87171",
                    background: f.paid ? "#34d39915" : "#f8717115",
                    border: `1px solid ${f.paid ? "#34d39940" : "#f8717140"}`,
                  }}
                >
                  {f.paid ? "Paid" : "Pending"}
                </span>
              </div>
            </div>
          ))}
        </div>
      </div>

      {/* pay now button */}
      {pendingFee > 0 && (
        <div className="p-5 rounded-xl border border-cyan-500/20 bg-cyan-500/5">
          <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4">
            <div>
              <p className="text-white font-semibold" style={{ fontFamily: "'Syne', sans-serif" }}>
                Outstanding Balance: <span className="text-red-400">₹{pendingFee.toLocaleString("en-IN")}</span>
              </p>
              <p className="text-slate-500 text-xs mt-1" style={{ fontFamily: "'DM Sans', sans-serif" }}>
                Pay online via UPI, Net Banking, or Debit/Credit Card
              </p>
            </div>
            <button
              className="relative group px-6 py-3 rounded-lg text-sm font-semibold text-white overflow-hidden flex-shrink-0"
              style={{ fontFamily: "'DM Sans', sans-serif" }}
            >
              <span className="absolute inset-0 rounded-lg" style={{ background: "linear-gradient(135deg, #0ea5e9, #6366f1)" }} />
              <span className="absolute inset-0 rounded-lg opacity-0 group-hover:opacity-100 transition-opacity duration-300"
                style={{ background: "linear-gradient(135deg, #38bdf8, #818cf8)", boxShadow: "0 0 20px rgba(99,102,241,0.4)" }} />
              <span className="relative">Pay Now →</span>
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
