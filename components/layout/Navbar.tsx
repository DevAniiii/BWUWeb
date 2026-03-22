"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useSession, signOut } from "next-auth/react";

const PUBLIC_NAV = [
  { label: "Home", href: "/" },
  {
    label: "Academics", href: "#",
    children: [
      { label: "Courses",     href: "/courses" },
      { label: "Departments", href: "/departments" },
      { label: "Faculty",     href: "/faculty" },
      { label: "Syllabus",    href: "/syllabus" },
    ],
  },
  {
    label: "Admissions", href: "#",
    children: [
      { label: "Apply Now",    href: "/admissions" },
      { label: "Eligibility",  href: "/admissions/eligibility" },
      { label: "Fee Structure",href: "/admissions/fees" },
      { label: "Scholarships", href: "/admissions/scholarships" },
    ],
  },
  { label: "Faculty",  href: "/faculty" },
  { label: "Events",   href: "/events" },
  { label: "Notices",  href: "/notices" },
  { label: "Contact",  href: "/contact" },
];

const STUDENT_NAV = [
  { label: "Overview",   href: "/dashboard" },
  { label: "Results",    href: "/dashboard/results" },
  { label: "Attendance", href: "/dashboard/attendance" },
  { label: "Notices",    href: "/dashboard/notices" },
  { label: "Pay Fees",   href: "/dashboard/fees" },
  { label: "Profile",    href: "/dashboard/profile" },
];

const ADMIN_NAV = [
  { label: "Dashboard", href: "/admin/dashboard" },
  { label: "Students",  href: "/admin/students" },
  { label: "Courses",   href: "/admin/courses" },
  { label: "Notices",   href: "/admin/notices" },
  { label: "Faculty",   href: "/admin/faculty" },
];

export default function Navbar() {
  const pathname = usePathname();
  const { data: session, status } = useSession();
  const role = (session?.user as any)?.role;

  const [scrolled, setScrolled]           = useState(false);
  const [mobileOpen, setMobileOpen]       = useState(false);
  const [activeDropdown, setActiveDropdown] = useState<string | null>(null);
  const dropdownTimeout                   = useRef<ReturnType<typeof setTimeout>>(null);
  const navRef                            = useRef<HTMLElement>(null);

  useEffect(() => {
    const onScroll = () => setScrolled(window.scrollY > 20);
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => window.removeEventListener("scroll", onScroll);
  }, []);

  useEffect(() => { setMobileOpen(false); setActiveDropdown(null); }, [pathname]);

  useEffect(() => {
    const handler = (e: MouseEvent) => {
      if (navRef.current && !navRef.current.contains(e.target as Node)) {
        setActiveDropdown(null); setMobileOpen(false);
      }
    };
    document.addEventListener("mousedown", handler);
    return () => document.removeEventListener("mousedown", handler);
  }, []);

  const isActive = (href: string) =>
    href !== "#" && (pathname === href || pathname.startsWith(href + "/"));

  const isLoggedIn = status === "authenticated";
  const isStudent  = isLoggedIn && role === "student";
  const isAdmin    = isLoggedIn && role === "admin";
  const navLinks   = isAdmin ? ADMIN_NAV : isStudent ? STUDENT_NAV : PUBLIC_NAV;

  return (
    <>
      <nav
        ref={navRef}
        className="fixed top-0 left-0 right-0 z-50 transition-all duration-500"
        style={{
          background: scrolled ? "rgba(2,8,18,0.92)" : "rgba(2,8,18,0.4)",
          backdropFilter: "blur(20px)",
          WebkitBackdropFilter: "blur(20px)",
          borderBottom: scrolled ? "1px solid rgba(255,255,255,0.06)" : "1px solid transparent",
          boxShadow: scrolled ? "0 4px 40px rgba(0,0,0,0.4)" : "none",
        }}
      >
        <div className="max-w-7xl mx-auto px-4 sm:px-6">
          <div className="flex items-center justify-between h-16">

            {/* ── Logo ── */}
            <Link href={isStudent ? "/dashboard" : isAdmin ? "/admin/dashboard" : "/"} className="flex items-center gap-3 group flex-shrink-0">
              <div className="relative w-8 h-8 flex-shrink-0">
                <div className="absolute inset-0 rounded-lg opacity-80 group-hover:opacity-100 transition-opacity duration-300"
                  style={{ background: "linear-gradient(135deg, #0ea5e9, #6366f1)" }} />
                <div className="absolute inset-0 flex items-center justify-center">
                  <span className="text-white text-xs font-bold" style={{ fontFamily: "'Syne', sans-serif" }}>BU</span>
                </div>
                <div className="absolute inset-0 rounded-lg opacity-0 group-hover:opacity-60 transition-opacity duration-300 blur-md"
                  style={{ background: "linear-gradient(135deg, #0ea5e9, #6366f1)" }} />
              </div>
              <div className="hidden sm:block">
                <span className="text-white font-bold text-base leading-none block" style={{ fontFamily: "'Syne', sans-serif" }}>Brainware</span>
                <span className="text-slate-500 text-[10px] tracking-widest uppercase leading-none" style={{ fontFamily: "'DM Sans', sans-serif" }}>University</span>
              </div>
            </Link>

            {/* ── Desktop Nav ── */}
            <div className="hidden lg:flex items-center gap-1">
              {navLinks.map((link: any) =>
                link.children ? (
                  <div key={link.label} className="relative"
                    onMouseEnter={() => { clearTimeout(dropdownTimeout.current); setActiveDropdown(link.label); }}
                    onMouseLeave={() => { dropdownTimeout.current = setTimeout(() => setActiveDropdown(null), 120); }}
                  >
                    <button
                      className={`flex items-center gap-1 px-3 py-2 rounded-lg text-sm transition-all duration-200 ${activeDropdown === link.label ? "text-cyan-400 bg-cyan-500/8" : "text-slate-400 hover:text-slate-200 hover:bg-white/5"}`}
                      style={{ fontFamily: "'DM Sans', sans-serif" }}
                    >
                      {link.label}
                      <svg className={`w-3 h-3 transition-transform duration-200 ${activeDropdown === link.label ? "rotate-180" : ""}`} fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2.5}>
                        <path strokeLinecap="round" strokeLinejoin="round" d="M19 9l-7 7-7-7" />
                      </svg>
                    </button>
                    <div className="absolute top-full left-0 mt-1 w-48 py-1 rounded-xl border border-slate-800 overflow-hidden"
                      style={{
                        background: "rgba(3,13,26,0.97)", backdropFilter: "blur(20px)",
                        boxShadow: "0 20px 60px rgba(0,0,0,0.5), 0 0 0 1px rgba(255,255,255,0.04)",
                        opacity: activeDropdown === link.label ? 1 : 0,
                        transform: activeDropdown === link.label ? "translateY(0) scale(1)" : "translateY(-6px) scale(0.97)",
                        pointerEvents: activeDropdown === link.label ? "auto" : "none",
                        transition: "opacity 0.18s ease, transform 0.18s ease",
                      }}
                    >
                      <div className="h-px mx-3 mb-1" style={{ background: "linear-gradient(to right, #0ea5e9, #6366f1, transparent)" }} />
                      {link.children.map((child: any) => (
                        <Link key={child.href} href={child.href}
                          className={`flex items-center gap-2 px-4 py-2 text-sm transition-all duration-150 group/item ${isActive(child.href) ? "text-cyan-400 bg-cyan-500/8" : "text-slate-400 hover:text-white hover:bg-white/5"}`}
                          style={{ fontFamily: "'DM Sans', sans-serif" }}
                        >
                          <span className="w-1 h-1 rounded-full bg-slate-700 group-hover/item:bg-cyan-500 transition-colors duration-150 flex-shrink-0" />
                          {child.label}
                        </Link>
                      ))}
                    </div>
                  </div>
                ) : (
                  <Link key={link.label} href={link.href}
                    className={`px-3 py-2 rounded-lg text-sm transition-all duration-200 ${isActive(link.href) ? "text-cyan-400 bg-cyan-500/8" : "text-slate-400 hover:text-slate-200 hover:bg-white/5"}`}
                    style={{ fontFamily: "'DM Sans', sans-serif" }}
                  >
                    {link.label}
                    {isActive(link.href) && <span className="block h-px mt-0.5 bg-gradient-to-r from-cyan-500 to-transparent rounded-full" />}
                  </Link>
                )
              )}
            </div>

            {/* ── Desktop Right CTA ── */}
            <div className="hidden lg:flex items-center gap-3">
              {isLoggedIn ? (
                <>
                  {/* user badge */}
                  <div className="flex items-center gap-2 px-3 py-1.5 rounded-lg border border-slate-800 bg-slate-900/60">
                    <div className="w-6 h-6 rounded-md flex items-center justify-center text-[10px] font-bold text-white"
                      style={{ background: "linear-gradient(135deg, #0ea5e9, #6366f1)" }}>
                      {session?.user?.name?.split(" ").map((n) => n[0]).join("").slice(0, 2).toUpperCase()}
                    </div>
                    <span className="text-slate-300 text-xs font-mono">
                      {(session?.user as any)?.studentCode}
                    </span>
                  </div>
                  {/* logout */}
                  <button
                    onClick={() => signOut({ callbackUrl: "/" })}
                    className="px-4 py-2 text-sm text-slate-400 hover:text-red-400 transition-colors duration-200 flex items-center gap-1.5"
                    style={{ fontFamily: "'DM Sans', sans-serif" }}
                  >
                    <svg className="w-3.5 h-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
                      <path strokeLinecap="round" strokeLinejoin="round" d="M17 16l4-4m0 0l-4-4m4 4H7m6 4v1a3 3 0 01-3 3H6a3 3 0 01-3-3V7a3 3 0 013-3h4a3 3 0 013 3v1" />
                    </svg>
                    Logout
                  </button>
                </>
              ) : (
                <>
                  <Link href="/login"
                    className="px-4 py-2 text-sm text-slate-400 hover:text-white transition-colors duration-200"
                    style={{ fontFamily: "'DM Sans', sans-serif" }}
                  >
                    Login
                  </Link>
                  <Link href="/admissions"
                    className="relative group px-4 py-2 rounded-lg text-sm font-medium text-white overflow-hidden"
                    style={{ fontFamily: "'DM Sans', sans-serif" }}
                  >
                    <span className="absolute inset-0 rounded-lg" style={{ background: "linear-gradient(135deg, #0ea5e9, #6366f1)" }} />
                    <span className="absolute inset-0 rounded-lg opacity-0 group-hover:opacity-100 transition-opacity duration-300"
                      style={{ background: "linear-gradient(135deg, #38bdf8, #818cf8)", boxShadow: "0 0 20px rgba(99,102,241,0.5)" }} />
                    <span className="relative">Apply Now</span>
                  </Link>
                </>
              )}
            </div>

            {/* ── Mobile hamburger ── */}
            <button
              onClick={() => setMobileOpen((v) => !v)}
              className="lg:hidden flex flex-col items-center justify-center w-9 h-9 gap-1.5 rounded-lg hover:bg-white/5 transition-colors"
            >
              <span className={`block w-5 h-px bg-slate-400 transition-all duration-300 ${mobileOpen ? "rotate-45 translate-y-[5px]" : ""}`} />
              <span className={`block w-5 h-px bg-slate-400 transition-all duration-300 ${mobileOpen ? "opacity-0 scale-x-0" : ""}`} />
              <span className={`block w-5 h-px bg-slate-400 transition-all duration-300 ${mobileOpen ? "-rotate-45 -translate-y-[5px]" : ""}`} />
            </button>
          </div>
        </div>

        {/* ── Mobile Menu ── */}
        <div className="lg:hidden overflow-hidden"
          style={{ maxHeight: mobileOpen ? "600px" : "0", opacity: mobileOpen ? 1 : 0, transition: "max-height 0.4s ease, opacity 0.3s ease" }}
        >
          <div className="border-t border-slate-800/60 px-4 py-4 space-y-1" style={{ background: "rgba(2,8,18,0.98)" }}>
            {navLinks.map((link: any) => (
              <Link key={link.label} href={link.href}
                className={`block px-3 py-2.5 rounded-lg text-sm transition-all ${isActive(link.href) ? "text-cyan-400 bg-cyan-500/8" : "text-slate-400 hover:text-white hover:bg-white/5"}`}
                style={{ fontFamily: "'DM Sans', sans-serif" }}
              >
                {link.label}
              </Link>
            ))}
            <div className="pt-3 border-t border-slate-800/60">
              {isLoggedIn ? (
                <button
                  onClick={() => signOut({ callbackUrl: "/" })}
                  className="w-full text-center px-4 py-2.5 rounded-lg text-sm text-red-400 border border-red-500/20 hover:bg-red-500/5 transition-all"
                  style={{ fontFamily: "'DM Sans', sans-serif" }}
                >
                  Logout
                </button>
              ) : (
                <div className="flex flex-col gap-2">
                  <Link href="/login"
                    className="block text-center px-4 py-2.5 rounded-lg text-sm text-slate-400 border border-slate-800 hover:border-slate-700 hover:text-white transition-all"
                    style={{ fontFamily: "'DM Sans', sans-serif" }}
                  >
                    Login
                  </Link>
                  <Link href="/admissions"
                    className="block text-center px-4 py-2.5 rounded-lg text-sm font-medium text-white"
                    style={{ background: "linear-gradient(135deg, #0ea5e9, #6366f1)", fontFamily: "'DM Sans', sans-serif" }}
                  >
                    Apply Now
                  </Link>
                </div>
              )}
            </div>
          </div>
        </div>
      </nav>
      <div className="h-16" />
    </>
  );
}
