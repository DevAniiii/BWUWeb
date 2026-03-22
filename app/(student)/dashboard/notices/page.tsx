import { connectDB } from "@/lib/mongodb";
import Notice from "@/models/Notice.model";

async function getNotices() {
  await connectDB();
  return Notice.find({}).sort({ createdAt: -1 }).limit(20).lean();
}

const TAG_COLORS: Record<string, { text: string; bg: string; border: string }> = {
  Admission: { text: "#38bdf8", bg: "#38bdf815", border: "#38bdf840" },
  Exam:      { text: "#f87171", bg: "#f8717115", border: "#f8717140" },
  Event:     { text: "#818cf8", bg: "#818cf815", border: "#818cf840" },
  Result:    { text: "#34d399", bg: "#34d39915", border: "#34d39940" },
  Holiday:   { text: "#fbbf24", bg: "#fbbf2415", border: "#fbbf2440" },
  General:   { text: "#94a3b8", bg: "#94a3b815", border: "#94a3b840" },
};

export default async function NoticesPage() {
  const notices = await getNotices() as any[];

  return (
    <div className="p-6 lg:p-8 pt-20 lg:pt-8">
      <div className="mb-8">
        <h1
          className="text-2xl md:text-3xl font-bold text-white"
          style={{ fontFamily: "'Syne', sans-serif" }}
        >
          Notice Board
        </h1>
        <p className="text-slate-500 text-sm mt-1" style={{ fontFamily: "'DM Sans', sans-serif" }}>
          Latest announcements from the university
        </p>
      </div>

      {notices.length === 0 ? (
        <div className="flex flex-col items-center justify-center h-64 text-slate-600 border border-slate-800 rounded-xl">
          <svg className="w-10 h-10 mb-3 opacity-30" fill="none" viewBox="0 0 24 24" stroke="currentColor">
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.5} d="M15 17h5l-1.405-1.405A2.032 2.032 0 0118 14.158V11a6.002 6.002 0 00-4-5.659V5a2 2 0 10-4 0v.341C7.67 6.165 6 8.388 6 11v3.159c0 .538-.214 1.055-.595 1.436L4 17h5m6 0v1a3 3 0 11-6 0v-1m6 0H9" />
          </svg>
          <p style={{ fontFamily: "'DM Sans', sans-serif" }}>No notices yet</p>
        </div>
      ) : (
        <div className="space-y-3">
          {notices.map((n: any, i: number) => {
            const tc = TAG_COLORS[n.tag] ?? TAG_COLORS.General;
            return (
              <div
                key={i}
                className="group p-5 rounded-xl border border-slate-800 bg-slate-900/50 hover:border-slate-700 hover:bg-slate-900/80 transition-all duration-200"
              >
                <div className="flex items-start gap-4">
                  <div className="flex-shrink-0 mt-0.5">
                    <span
                      className="text-[10px] font-mono font-bold px-2 py-0.5 rounded"
                      style={{ color: tc.text, background: tc.bg, border: `1px solid ${tc.border}` }}
                    >
                      {n.tag ?? "General"}
                    </span>
                  </div>
                  <div className="flex-1 min-w-0">
                    <div className="flex items-center gap-2 mb-1">
                      {n.pinned && (
                        <span className="w-1.5 h-1.5 rounded-full bg-red-400 animate-pulse flex-shrink-0" />
                      )}
                      <p
                        className="text-slate-200 text-sm font-medium group-hover:text-white transition-colors"
                        style={{ fontFamily: "'DM Sans', sans-serif" }}
                      >
                        {n.title}
                      </p>
                    </div>
                    {n.body && (
                      <p
                        className="text-slate-500 text-xs leading-relaxed mt-1"
                        style={{ fontFamily: "'DM Sans', sans-serif" }}
                      >
                        {n.body}
                      </p>
                    )}
                  </div>
                  <div className="flex-shrink-0 text-xs text-slate-600 font-mono whitespace-nowrap">
                    {new Date(n.createdAt).toLocaleDateString("en-IN", {
                      day: "2-digit", month: "short", year: "numeric",
                    })}
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
