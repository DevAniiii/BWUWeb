"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";

const NOTICES = [
  { tag: "Admission", date: "20 Mar 2026", title: "B.Tech 2026-27 Admissions Open — Apply before April 30", hot: true },
  { tag: "Exam", date: "18 Mar 2026", title: "End Semester Examination Schedule Released — Summer 2026", hot: false },
  { tag: "Event", date: "15 Mar 2026", title: "TechFest 2026 — Annual Tech Carnival registrations now open", hot: true },
  { tag: "Result", date: "12 Mar 2026", title: "Semester 4 Results Published — Check Student Portal", hot: false },
  { tag: "Holiday", date: "10 Mar 2026", title: "University closed on March 25 for Holi celebrations", hot: false },
];

const TAG_COLORS: Record<string, string> = {
  Admission: "#38bdf8",
  Exam: "#fb7185",
  Event: "#818cf8",
  Result: "#34d399",
  Holiday: "#fbbf24",
};

export default function NoticeSection() {
  const ref = useRef<HTMLDivElement>(null);
  const [visible, setVisible] = useState(false);

  useEffect(() => {
    const obs = new IntersectionObserver(
      ([e]) => { if (e.isIntersecting) setVisible(true); },
      { threshold: 0.1 }
    );
    if (ref.current) obs.observe(ref.current);
    return () => obs.disconnect();
  }, []);

  return (
    <section className="bg-[#030d1a] py-28 px-6 border-t border-slate-800/50">
      <div className="max-w-6xl mx-auto">
        <div
          ref={ref}
          className="flex flex-col lg:flex-row gap-12"
          style={{
            opacity: visible ? 1 : 0,
            transform: visible ? "translateY(0)" : "translateY(24px)",
            transition: "opacity 0.7s ease, transform 0.7s ease",
          }}
        >

          <div className="lg:w-64 flex-shrink-0">
            <span className="text-xs font-mono tracking-widest text-cyan-500 uppercase block mb-3">
              Latest Updates
            </span>
            <h2
              className="text-3xl md:text-4xl font-bold text-white mb-4"
              style={{ fontFamily: "'Syne', sans-serif" }}
            >
              Notice Board
            </h2>
            <p
              className="text-slate-500 text-sm leading-relaxed mb-6"
              style={{ fontFamily: "'DM Sans', sans-serif" }}
            >
              Stay updated with announcements, exam schedules, and events.
            </p>
            <Link
              href="/notices"
              className="inline-flex items-center gap-2 text-sm text-cyan-400 hover:text-cyan-300 transition-colors font-mono"
            >
              View all notices →
            </Link>
          </div>

          <div className="flex-1 space-y-2">
            {NOTICES.map((n, i) => (
              <div
                key={i}
                className="group flex items-start gap-4 p-4 rounded-lg border border-slate-800/60 hover:border-slate-700 hover:bg-slate-900/40 transition-all duration-300 cursor-pointer"
                style={{
                  opacity: visible ? 1 : 0,
                  transform: visible ? "translateX(0)" : "translateX(20px)",
                  transition: `opacity 0.5s ease ${i * 80 + 200}ms, transform 0.5s ease ${i * 80 + 200}ms`,
                }}
              >
                <div className="flex-shrink-0 mt-0.5">
                  <span
                    className="text-[10px] font-mono font-bold px-2 py-0.5 rounded"
                    style={{
                      color: TAG_COLORS[n.tag] || "#94a3b8",
                      background: `${TAG_COLORS[n.tag]}18` || "transparent",
                      border: `1px solid ${TAG_COLORS[n.tag]}40`,
                    }}
                  >
                    {n.tag}
                  </span>
                </div>
                <div className="flex-1 min-w-0">
                  <p
                    className="text-slate-300 text-sm group-hover:text-white transition-colors duration-200 leading-snug"
                    style={{ fontFamily: "'DM Sans', sans-serif" }}
                  >
                    {n.hot && (
                      <span className="inline-block w-1.5 h-1.5 rounded-full bg-red-400 mr-2 animate-pulse align-middle" />
                    )}
                    {n.title}
                  </p>
                </div>
                <div className="flex-shrink-0 text-xs text-slate-600 font-mono whitespace-nowrap">
                  {n.date}
                </div>
              </div>
            ))}
          </div>
        </div>
      </div>
    </section>
  );
}
