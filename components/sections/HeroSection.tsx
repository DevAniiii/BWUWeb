"use client";

import { useEffect, useRef, useState } from "react";
import ParticleField from "@/components/effects/ParticleField";
import Link from "next/link";

const TYPED_WORDS = [
  "Innovation.",
  "Excellence.",
  "Technology.",
  "the Future.",
];

export default function HeroSection() {
  const [wordIndex, setWordIndex] = useState(0);
  const [displayed, setDisplayed] = useState("");
  const [deleting, setDeleting] = useState(false);
  const [mounted, setMounted] = useState(false);
  const timeoutRef = useRef<number | undefined>(undefined);

  // mount animation
  useEffect(() => {
    const t = setTimeout(() => setMounted(true), 100);
    return () => clearTimeout(t);
  }, []);

  // typewriter
  useEffect(() => {
    const word = TYPED_WORDS[wordIndex];
    if (!deleting && displayed.length < word.length) {
      timeoutRef.current = window.setTimeout(
        () => setDisplayed(word.slice(0, displayed.length + 1)),
        90
      );
    } else if (!deleting && displayed.length === word.length) {
      timeoutRef.current = window.setTimeout(() => setDeleting(true), 1800);
    } else if (deleting && displayed.length > 0) {
      timeoutRef.current = window.setTimeout(
        () => setDisplayed(displayed.slice(0, -1)),
        45
      );
    } else if (deleting && displayed.length === 0) {
      setDeleting(false);
      setWordIndex((i) => (i + 1) % TYPED_WORDS.length);
    }
    return () => window.clearTimeout(timeoutRef.current);
  }, [displayed, deleting, wordIndex]);

  return (
    <section className="relative min-h-screen flex items-center justify-center overflow-hidden bg-[#020812]">
      {/* grid overlay */}
      <div
        className="absolute inset-0 opacity-[0.035]"
        style={{
          backgroundImage:
            "linear-gradient(rgba(100,200,255,0.8) 1px, transparent 1px), linear-gradient(90deg, rgba(100,200,255,0.8) 1px, transparent 1px)",
          backgroundSize: "60px 60px",
          zIndex: 0,
        }}
      />

      {/* radial glow center */}
      <div
        className="absolute inset-0"
        style={{
          background:
            "radial-gradient(ellipse 70% 60% at 50% 50%, rgba(14,60,120,0.45) 0%, transparent 70%)",
          zIndex: 0,
        }}
      />

      {/* particles */}
      <ParticleField />

      {/* scanline effect */}
      <div
        className="absolute inset-0 pointer-events-none"
        style={{
          background:
            "repeating-linear-gradient(0deg, transparent, transparent 2px, rgba(0,0,0,0.03) 2px, rgba(0,0,0,0.03) 4px)",
          zIndex: 2,
        }}
      />

      {/* content */}
      <div
        className="relative text-center px-6 max-w-5xl mx-auto"
        style={{ zIndex: 3 }}
      >
        {/* top badge */}
        <div
          className={`inline-flex items-center gap-2 mb-8 px-4 py-2 rounded-full border border-cyan-500/30 bg-cyan-500/5 text-cyan-400 text-xs font-mono tracking-widest uppercase transition-all duration-700 ${
            mounted ? "opacity-100 translate-y-0" : "opacity-0 translate-y-4"
          }`}
        >
          <span className="w-1.5 h-1.5 rounded-full bg-cyan-400 animate-pulse" />
          Est. 2000 · Barasat, West Bengal
        </div>

        {/* main heading */}
        <h1
          className={`font-display text-5xl md:text-7xl lg:text-8xl font-bold leading-none tracking-tight mb-6 transition-all duration-700 delay-150 ${
            mounted ? "opacity-100 translate-y-0" : "opacity-0 translate-y-6"
          }`}
        >
          <span
            className="block text-white"
            style={{ fontFamily: "'Syne', sans-serif" }}
          >
            Brainware
          </span>
          <span
            className="block"
            style={{
              fontFamily: "'Syne', sans-serif",
              background:
                "linear-gradient(135deg, #38bdf8 0%, #6366f1 50%, #a78bfa 100%)",
              WebkitBackgroundClip: "text",
              WebkitTextFillColor: "transparent",
              backgroundClip: "text",
            }}
          >
            University
          </span>
        </h1>

        {/* typewriter line */}
        <div
          className={`flex items-center justify-center gap-3 mb-8 transition-all duration-700 delay-300 ${
            mounted ? "opacity-100 translate-y-0" : "opacity-0 translate-y-6"
          }`}
        >
          <span
            className="text-slate-400 text-xl md:text-2xl font-light"
            style={{ fontFamily: "'DM Sans', sans-serif" }}
          >
            Shaping minds for
          </span>
          <span
            className="text-xl md:text-2xl font-semibold text-cyan-300 min-w-[160px] text-left"
            style={{ fontFamily: "'DM Sans', sans-serif" }}
          >
            {displayed}
            <span className="animate-pulse text-cyan-400">|</span>
          </span>
        </div>

        {/* description */}
        <p
          className={`text-slate-400 text-base md:text-lg max-w-2xl mx-auto mb-12 leading-relaxed transition-all duration-700 delay-500 ${
            mounted ? "opacity-100 translate-y-0" : "opacity-0 translate-y-6"
          }`}
          style={{ fontFamily: "'DM Sans', sans-serif" }}
        >
          A premier institution offering world-class education in Engineering,
          Management, and Sciences. Empowering the next generation of leaders
          and innovators.
        </p>

        {/* CTA buttons */}
        <div
          className={`flex flex-col sm:flex-row items-center justify-center gap-4 mb-16 transition-all duration-700 delay-700 ${
            mounted ? "opacity-100 translate-y-0" : "opacity-0 translate-y-6"
          }`}
        >
          <Link
            href="/admissions"
            className="group relative px-8 py-4 rounded-lg font-semibold text-sm tracking-wide overflow-hidden transition-all duration-300"
            style={{ fontFamily: "'DM Sans', sans-serif" }}
          >
            <span
              className="absolute inset-0 rounded-lg"
              style={{
                background:
                  "linear-gradient(135deg, #0ea5e9 0%, #6366f1 100%)",
              }}
            />
            <span className="absolute inset-0 rounded-lg opacity-0 group-hover:opacity-100 transition-opacity duration-300"
              style={{
                background: "linear-gradient(135deg, #38bdf8 0%, #818cf8 100%)",
                boxShadow: "0 0 30px rgba(99,102,241,0.6)",
              }}
            />
            <span className="relative text-white">Apply Now →</span>
          </Link>

          <Link
            href="/courses"
            className="group px-8 py-4 rounded-lg font-semibold text-sm tracking-wide border border-slate-600 text-slate-300 hover:border-cyan-500/60 hover:text-cyan-300 transition-all duration-300"
            style={{ fontFamily: "'DM Sans', sans-serif" }}
          >
            Explore Courses
          </Link>
        </div>

        {/* stats row */}
        <div
          className={`grid grid-cols-2 md:grid-cols-4 gap-px border border-slate-800/60 rounded-xl overflow-hidden transition-all duration-700 delay-[900ms] ${
            mounted ? "opacity-100 translate-y-0" : "opacity-0 translate-y-6"
          }`}
        >
          {[
            { value: "15,000+", label: "Students" },
            { value: "500+", label: "Faculty" },
            { value: "50+", label: "Programs" },
            { value: "25+", label: "Years Legacy" },
          ].map((s, i) => (
            <div
              key={i}
              className="bg-slate-900/60 backdrop-blur-sm px-6 py-5 text-center hover:bg-slate-800/60 transition-colors duration-300"
            >
              <div
                className="text-2xl md:text-3xl font-bold text-cyan-300 mb-1"
                style={{ fontFamily: "'Syne', sans-serif" }}
              >
                {s.value}
              </div>
              <div
                className="text-xs text-slate-500 uppercase tracking-widest"
                style={{ fontFamily: "'DM Sans', sans-serif" }}
              >
                {s.label}
              </div>
            </div>
          ))}
        </div>
      </div>

      {/* bottom fade */}
      <div
        className="absolute bottom-0 left-0 right-0 h-32 pointer-events-none"
        style={{
          background:
            "linear-gradient(to bottom, transparent, #020812)",
          zIndex: 4,
        }}
      />

      {/* scroll indicator */}
      <div
        className="absolute bottom-8 left-1/2 -translate-x-1/2 flex flex-col items-center gap-2"
        style={{ zIndex: 5 }}
      >
        <span className="text-slate-600 text-xs tracking-widest uppercase font-mono">
          scroll
        </span>
        <div className="w-px h-8 bg-gradient-to-b from-slate-600 to-transparent animate-pulse" />
      </div>
    </section>
  );
}
