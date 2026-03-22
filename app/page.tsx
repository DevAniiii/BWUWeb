"use client";

import { useState, useEffect } from "react";
import { signIn } from "next-auth/react";
import { useRouter, useSearchParams } from "next/navigation";
import Link from "next/link";

export default function LoginPage() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const callbackUrl = searchParams.get("callbackUrl") || "/dashboard";

  const [studentCode, setStudentCode] = useState("");
  const [password, setPassword] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [showPass, setShowPass] = useState(false);

 
  useEffect(() => {
    const urlError = searchParams.get("error");
    if (urlError) {
      setError("Invalid student code or password. Please try again.");
    }
  }, [searchParams]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError("");

    if (!studentCode.trim()) {
      setError("Please enter your student code.");
      return;
    }
    if (!password) {
      setError("Please enter your password.");
      return;
    }

    setLoading(true);

    const res = await signIn("credentials", {
      redirect: false,
      studentCode: studentCode.trim().toUpperCase(),
      password,
    });

    setLoading(false);

    if (!res) {
      setError("Something went wrong. Please try again.");
      return;
    }

    if (res.error) {
      setError("Invalid student code or password. Please try again.");
      return;
    }

    if (res.ok) {
      router.push(callbackUrl);
      router.refresh();
    }
  };

  return (
    <main className="min-h-screen bg-[#020812] flex items-center justify-center px-4 relative overflow-hidden">

      <div
        className="absolute inset-0 pointer-events-none"
        style={{
          background: "radial-gradient(ellipse 60% 50% at 50% 40%, rgba(14,60,120,0.35) 0%, transparent 70%)",
        }}
      />
      <div
        className="absolute inset-0 opacity-[0.03] pointer-events-none"
        style={{
          backgroundImage:
            "linear-gradient(rgba(100,200,255,0.8) 1px, transparent 1px), linear-gradient(90deg, rgba(100,200,255,0.8) 1px, transparent 1px)",
          backgroundSize: "60px 60px",
        }}
      />

      <div className="relative w-full max-w-md z-10">
        <div
          className="rounded-2xl border border-slate-800 p-8"
          style={{ background: "rgba(3, 13, 26, 0.85)", backdropFilter: "blur(20px)" }}
        >

          <div className="flex flex-col items-center mb-8">
            <div className="relative w-12 h-12 mb-4">
              <div
                className="absolute inset-0 rounded-xl"
                style={{ background: "linear-gradient(135deg, #0ea5e9, #6366f1)" }}
              />
              <div className="absolute inset-0 flex items-center justify-center">
                <span className="text-white font-bold text-lg" style={{ fontFamily: "'Syne', sans-serif" }}>
                  BU
                </span>
              </div>
              <div
                className="absolute inset-0 rounded-xl blur-lg opacity-40"
                style={{ background: "linear-gradient(135deg, #0ea5e9, #6366f1)" }}
              />
            </div>
            <h1 className="text-white text-2xl font-bold" style={{ fontFamily: "'Syne', sans-serif" }}>
              Student Portal
            </h1>
            <p className="text-slate-500 text-sm mt-1" style={{ fontFamily: "'DM Sans', sans-serif" }}>
              Brainware University
            </p>
          </div>

          {error && (
            <div
              className="mb-5 px-4 py-3 rounded-lg border border-red-500/30 bg-red-500/10 text-red-400 text-sm flex items-center gap-2"
              style={{ fontFamily: "'DM Sans', sans-serif" }}
            >
              <svg className="w-4 h-4 flex-shrink-0" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
                <path strokeLinecap="round" strokeLinejoin="round" d="M12 9v4m0 4h.01M10.29 3.86L1.82 18a2 2 0 001.71 3h16.94a2 2 0 001.71-3L13.71 3.86a2 2 0 00-3.42 0z" />
              </svg>
              {error}
            </div>
          )}

          <form onSubmit={handleSubmit} className="space-y-5">

            <div>
              <label
                className="block text-xs font-medium text-slate-400 mb-2 tracking-wide uppercase"
                style={{ fontFamily: "'DM Sans', sans-serif" }}
              >
                Student Code
              </label>
              <input
                type="text"
                value={studentCode}
                onChange={(e) => setStudentCode(e.target.value)}
                placeholder="BWU/BCA/24/359"
                spellCheck={false}
                autoComplete="off"
                className="w-full px-4 py-3 rounded-lg border border-slate-800 bg-slate-900/60 text-white placeholder-slate-600 text-sm font-mono focus:outline-none focus:border-cyan-500/60 focus:ring-1 focus:ring-cyan-500/20 transition-all duration-200"
                style={{ letterSpacing: "0.05em" }}
              />
            </div>

            <div>
              <label
                className="block text-xs font-medium text-slate-400 mb-2 tracking-wide uppercase"
                style={{ fontFamily: "'DM Sans', sans-serif" }}
              >
                Password
              </label>
              <div className="relative">
                <input
                  type={showPass ? "text" : "password"}
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="Enter your password"
                  className="w-full px-4 py-3 pr-11 rounded-lg border border-slate-800 bg-slate-900/60 text-white placeholder-slate-600 text-sm focus:outline-none focus:border-cyan-500/60 focus:ring-1 focus:ring-cyan-500/20 transition-all duration-200"
                  style={{ fontFamily: "'DM Sans', sans-serif" }}
                />
                <button
                  type="button"
                  onClick={() => setShowPass((v) => !v)}
                  className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-600 hover:text-slate-400 transition-colors"
                >
                  {showPass ? (
                    <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
                      <path strokeLinecap="round" strokeLinejoin="round" d="M13.875 18.825A10.05 10.05 0 0112 19c-4.478 0-8.268-2.943-9.543-7a9.97 9.97 0 011.563-3.029m5.858.908a3 3 0 114.243 4.243M9.878 9.878l4.242 4.242M9.88 9.88l-3.29-3.29m7.532 7.532l3.29 3.29M3 3l3.59 3.59m0 0A9.953 9.953 0 0112 5c4.478 0 8.268 2.943 9.543 7a10.025 10.025 0 01-4.132 4.411m0 0L21 21" />
                    </svg>
                  ) : (
                    <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
                      <path strokeLinecap="round" strokeLinejoin="round" d="M15 12a3 3 0 11-6 0 3 3 0 016 0z" />
                      <path strokeLinecap="round" strokeLinejoin="round" d="M2.458 12C3.732 7.943 7.523 5 12 5c4.478 0 8.268 2.943 9.542 7-1.274 4.057-5.064 7-9.542 7-4.477 0-8.268-2.943-9.542-7z" />
                    </svg>
                  )}
                </button>
              </div>
            </div>

            <button
              type="submit"
              disabled={loading}
              className="relative w-full py-3 rounded-lg text-sm font-semibold text-white overflow-hidden transition-all duration-300 disabled:opacity-60 disabled:cursor-not-allowed group mt-2"
              style={{ fontFamily: "'DM Sans', sans-serif" }}
            >
              <span
                className="absolute inset-0 rounded-lg"
                style={{ background: "linear-gradient(135deg, #0ea5e9, #6366f1)" }}
              />
              <span
                className="absolute inset-0 rounded-lg opacity-0 group-hover:opacity-100 transition-opacity duration-300"
                style={{ background: "linear-gradient(135deg, #38bdf8, #818cf8)", boxShadow: "0 0 24px rgba(99,102,241,0.5)" }}
              />
              <span className="relative flex items-center justify-center gap-2">
                {loading ? (
                  <>
                    <svg className="w-4 h-4 animate-spin" fill="none" viewBox="0 0 24 24">
                      <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4" />
                      <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8v8z" />
                    </svg>
                    Signing in...
                  </>
                ) : (
                  "Sign In"
                )}
              </span>
            </button>
          </form>

          <p
            className="text-center text-slate-600 text-xs mt-6"
            style={{ fontFamily: "'DM Sans', sans-serif" }}
          >
            Having trouble logging in?{" "}
            <Link href="/contact" className="text-cyan-600 hover:text-cyan-400 transition-colors">
              Contact Admin
            </Link>
          </p>
        </div>

        <div className="text-center mt-5">
          <Link
            href="/"
            className="text-slate-600 hover:text-slate-400 text-sm transition-colors inline-flex items-center gap-1"
            style={{ fontFamily: "'DM Sans', sans-serif" }}
          >
            <svg className="w-3.5 h-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
              <path strokeLinecap="round" strokeLinejoin="round" d="M10 19l-7-7m0 0l7-7m-7 7h18" />
            </svg>
            Back to Home
          </Link>
        </div>
      </div>
    </main>
  );
}
