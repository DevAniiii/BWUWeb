"use client";

import { useEffect, useRef, useState } from "react";

const FEATURES = [
  {
    icon: "⬡",
    title: "World-Class Faculty",
    desc: "Learn from industry veterans and research pioneers with decades of real-world expertise.",
    accent: "#38bdf8",
  },
  {
    icon: "◈",
    title: "Industry Connect",
    desc: "200+ MoUs with leading companies ensuring top placements and internship opportunities.",
    accent: "#818cf8",
  },
  {
    icon: "◉",
    title: "Research & Innovation",
    desc: "State-of-the-art labs and research centers pushing the boundaries of modern science.",
    accent: "#34d399",
  },
  {
    icon: "◆",
    title: "Digital Campus",
    desc: "Fully integrated smart campus with AI-powered learning tools and 24/7 connectivity.",
    accent: "#fb7185",
  },
  {
    icon: "◎",
    title: "Global Exposure",
    desc: "International exchange programs and collaborations with universities worldwide.",
    accent: "#fbbf24",
  },
  {
    icon: "⬟",
    title: "Holistic Development",
    desc: "Sports, arts, clubs, and cultural events for a balanced and enriching campus life.",
    accent: "#a78bfa",
  },
];

function FeatureCard({
  feature,
  index,
}: {
  feature: (typeof FEATURES)[0];
  index: number;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const [visible, setVisible] = useState(false);

  useEffect(() => {
    const obs = new IntersectionObserver(
      ([entry]) => { if (entry.isIntersecting) setVisible(true); },
      { threshold: 0.15 }
    );
    if (ref.current) obs.observe(ref.current);
    return () => obs.disconnect();
  }, []);

  return (
    <div
      ref={ref}
      className="group relative p-6 rounded-xl border border-slate-800 bg-slate-900/50 hover:border-slate-700 transition-all duration-500 overflow-hidden cursor-default"
      style={{
        opacity: visible ? 1 : 0,
        transform: visible ? "translateY(0)" : "translateY(24px)",
        transition: `opacity 0.6s ease ${index * 80}ms, transform 0.6s ease ${index * 80}ms, border-color 0.3s`,
      }}
    >

      <div
        className="absolute inset-0 opacity-0 group-hover:opacity-100 transition-opacity duration-500 rounded-xl"
        style={{
          background: `radial-gradient(circle at 30% 30%, ${feature.accent}12 0%, transparent 70%)`,
        }}
      />

      <div
        className="text-3xl mb-4 transition-transform duration-300 group-hover:scale-110 inline-block"
        style={{ color: feature.accent }}
      >
        {feature.icon}
      </div>
      <h3
        className="text-white font-semibold text-lg mb-2"
        style={{ fontFamily: "'Syne', sans-serif" }}
      >
        {feature.title}
      </h3>
      <p
        className="text-slate-500 text-sm leading-relaxed group-hover:text-slate-400 transition-colors duration-300"
        style={{ fontFamily: "'DM Sans', sans-serif" }}
      >
        {feature.desc}
      </p>

      <div
        className="absolute bottom-0 left-0 h-px w-0 group-hover:w-full transition-all duration-500"
        style={{ background: `linear-gradient(to right, ${feature.accent}, transparent)` }}
      />
    </div>
  );
}

export default function FeaturesSection() {
  const titleRef = useRef<HTMLDivElement>(null);
  const [titleVisible, setTitleVisible] = useState(false);

  useEffect(() => {
    const obs = new IntersectionObserver(
      ([e]) => { if (e.isIntersecting) setTitleVisible(true); },
      { threshold: 0.2 }
    );
    if (titleRef.current) obs.observe(titleRef.current);
    return () => obs.disconnect();
  }, []);

  return (
    <section className="relative bg-[#020812] py-28 px-6 overflow-hidden">

      <div
        className="absolute inset-0 opacity-[0.02]"
        style={{
          backgroundImage: "radial-gradient(rgba(100,200,255,0.8) 1px, transparent 1px)",
          backgroundSize: "32px 32px",
        }}
      />

      <div className="max-w-6xl mx-auto relative">
        <div
          ref={titleRef}
          className="text-center mb-16"
          style={{
            opacity: titleVisible ? 1 : 0,
            transform: titleVisible ? "translateY(0)" : "translateY(20px)",
            transition: "opacity 0.7s ease, transform 0.7s ease",
          }}
        >
          <span
            className="text-xs font-mono tracking-widest text-cyan-500 uppercase mb-4 block"
          >
            Why Brainware
          </span>
          <h2
            className="text-4xl md:text-5xl font-bold text-white mb-4"
            style={{ fontFamily: "'Syne', sans-serif" }}
          >
            Built for the{" "}
            <span
              style={{
                background: "linear-gradient(135deg, #38bdf8, #818cf8)",
                WebkitBackgroundClip: "text",
                WebkitTextFillColor: "transparent",
                backgroundClip: "text",
              }}
            >
              Bold & Curious
            </span>
          </h2>
          <p
            className="text-slate-500 text-lg max-w-xl mx-auto"
            style={{ fontFamily: "'DM Sans', sans-serif" }}
          >
            Everything you need to grow academically, professionally, and personally.
          </p>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
          {FEATURES.map((f, i) => (
            <FeatureCard key={i} feature={f} index={i} />
          ))}
        </div>
      </div>
    </section>
  );
}
