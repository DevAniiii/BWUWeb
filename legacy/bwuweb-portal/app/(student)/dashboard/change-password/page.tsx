"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";

export default function ChangePasswordPage() {
  const router = useRouter();
  const [form, setForm] = useState({ currentPassword: "", newPassword: "", confirmPassword: "" });
  const [loading, setLoading] = useState(false);
  const [error, setError]     = useState("");
  const [success, setSuccess] = useState(false);
  const [show, setShow]       = useState({ current: false, new: false, confirm: false });

  const set = (k: string, v: string) => setForm(f => ({ ...f, [k]: v }));

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(""); setSuccess(false);

    if (!form.currentPassword || !form.newPassword || !form.confirmPassword) {
      setError("All fields are required."); return;
    }
    if (form.newPassword.length < 6) {
      setError("New password must be at least 6 characters."); return;
    }
    if (form.newPassword !== form.confirmPassword) {
      setError("New passwords do not match."); return;
    }

    setLoading(true);
    try {
      const res = await fetch("/api/students/change-password", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ currentPassword: form.currentPassword, newPassword: form.newPassword }),
      });
      const data = await res.json();
      if (!res.ok) { setError(data.error || "Failed to change password."); return; }
      setSuccess(true);
      setForm({ currentPassword: "", newPassword: "", confirmPassword: "" });
      setTimeout(() => router.push("/dashboard"), 2000);
    } catch {
      setError("Something went wrong. Please try again.");
    } finally {
      setLoading(false);
    }
  };

  const inputCls = "w-full px-4 py-3 pr-11 rounded-lg border border-slate-800 bg-slate-900/60 text-white placeholder-slate-600 text-sm focus:outline-none focus:border-cyan-500/60 focus:ring-1 focus:ring-cyan-500/20 transition-all duration-200";

  const EyeIcon = ({ show, toggle }: { show: boolean; toggle: () => void }) => (
    <button type="button" onClick={toggle} className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-600 hover:text-slate-400 transition-colors">
      {show ? (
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
  );

  return (
    <div className="p-6 lg:p-8 pt-20 lg:pt-8">
      <div className="mb-8">
        <h1 className="text-2xl md:text-3xl font-bold text-white" style={{ fontFamily: "'Syne', sans-serif" }}>Change Password</h1>
        <p className="text-slate-500 text-sm mt-1" style={{ fontFamily: "'DM Sans', sans-serif" }}>Update your account password</p>
      </div>

      <div className="max-w-md">
        <div className="rounded-xl border border-slate-800 bg-slate-900/50 p-6">

          {error && (
            <div className="mb-5 px-4 py-3 rounded-lg border border-red-500/30 bg-red-500/10 text-red-400 text-sm flex items-center gap-2"
              style={{ fontFamily: "'DM Sans', sans-serif" }}>
              <svg className="w-4 h-4 flex-shrink-0" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
                <path strokeLinecap="round" strokeLinejoin="round" d="M12 9v4m0 4h.01M10.29 3.86L1.82 18a2 2 0 001.71 3h16.94a2 2 0 001.71-3L13.71 3.86a2 2 0 00-3.42 0z" />
              </svg>
              {error}
            </div>
          )}

          {success && (
            <div className="mb-5 px-4 py-3 rounded-lg border border-green-500/30 bg-green-500/10 text-green-400 text-sm flex items-center gap-2"
              style={{ fontFamily: "'DM Sans', sans-serif" }}>
              <svg className="w-4 h-4 flex-shrink-0" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
                <path strokeLinecap="round" strokeLinejoin="round" d="M5 13l4 4L19 7" />
              </svg>
              Password changed! Redirecting to dashboard...
            </div>
          )}

          <form onSubmit={handleSubmit} className="space-y-5">
            {[
              { label: "Current Password", key: "currentPassword", showKey: "current" },
              { label: "New Password",     key: "newPassword",     showKey: "new" },
              { label: "Confirm New Password", key: "confirmPassword", showKey: "confirm" },
            ].map(({ label, key, showKey }) => (
              <div key={key}>
                <label className="block text-xs font-medium text-slate-400 mb-2 tracking-wide uppercase"
                  style={{ fontFamily: "'DM Sans', sans-serif" }}>{label}</label>
                <div className="relative">
                  <input
                    type={(show as any)[showKey] ? "text" : "password"}
                    value={(form as any)[key]}
                    onChange={(e) => set(key, e.target.value)}
                    placeholder="••••••••"
                    className={inputCls}
                    style={{ fontFamily: "'DM Sans', sans-serif" }}
                  />
                  <EyeIcon show={(show as any)[showKey]} toggle={() => setShow(s => ({ ...s, [showKey]: !(s as any)[showKey] }))} />
                </div>
              </div>
            ))}

            <div className="pt-1">
              <button type="submit" disabled={loading}
                className="relative group w-full py-3 rounded-lg text-sm font-semibold text-white overflow-hidden disabled:opacity-60"
                style={{ fontFamily: "'DM Sans', sans-serif" }}>
                <span className="absolute inset-0 rounded-lg" style={{ background: "linear-gradient(135deg, #0ea5e9, #6366f1)" }} />
                <span className="absolute inset-0 rounded-lg opacity-0 group-hover:opacity-100 transition-opacity"
                  style={{ background: "linear-gradient(135deg, #38bdf8, #818cf8)", boxShadow: "0 0 20px rgba(99,102,241,0.4)" }} />
                <span className="relative flex items-center justify-center gap-2">
                  {loading ? (
                    <><svg className="w-4 h-4 animate-spin" fill="none" viewBox="0 0 24 24">
                      <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4"/>
                      <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8v8z"/>
                    </svg>Updating...</>
                  ) : "Update Password"}
                </span>
              </button>
            </div>
          </form>

          <div className="mt-4 p-3 rounded-lg bg-slate-800/40">
            <p className="text-slate-500 text-xs" style={{ fontFamily: "'DM Sans', sans-serif" }}>
              Password must be at least 6 characters. After changing, you will be redirected to the dashboard.
            </p>
          </div>
        </div>
      </div>
    </div>
  );
}
