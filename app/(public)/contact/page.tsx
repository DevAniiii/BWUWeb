import Link from "next/link";

export default function ContactPage() {
  return (
    <main className="min-h-screen bg-[#020812] pt-8 pb-20 px-6 relative overflow-hidden">
      {/* bg glow */}
      <div className="absolute inset-0 pointer-events-none"
        style={{ background: "radial-gradient(ellipse 70% 50% at 50% 20%, rgba(14,60,120,0.3) 0%, transparent 70%)" }} />
      <div className="absolute inset-0 opacity-[0.025] pointer-events-none"
        style={{
          backgroundImage: "linear-gradient(rgba(100,200,255,0.8) 1px, transparent 1px), linear-gradient(90deg, rgba(100,200,255,0.8) 1px, transparent 1px)",
          backgroundSize: "60px 60px",
        }} />

      <div className="max-w-5xl mx-auto relative z-10">
        {/* header */}
        <div className="text-center mb-14">
          <span className="text-xs font-mono tracking-widest text-cyan-500 uppercase block mb-3">Get In Touch</span>
          <h1 className="text-4xl md:text-5xl font-bold text-white mb-4" style={{ fontFamily: "'Syne', sans-serif" }}>
            Contact Us
          </h1>
          <p className="text-slate-500 text-lg max-w-xl mx-auto" style={{ fontFamily: "'DM Sans', sans-serif" }}>
            We're here to help. Reach out to us for admissions, academic queries, or any general information.
          </p>
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-3 gap-6 mb-12">
          {/* info cards */}
          {[
            {
              icon: <svg className="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.8}><path strokeLinecap="round" strokeLinejoin="round" d="M17.657 16.657L13.414 20.9a1.998 1.998 0 01-2.827 0l-4.244-4.243a8 8 0 1111.314 0z"/><path strokeLinecap="round" strokeLinejoin="round" d="M15 11a3 3 0 11-6 0 3 3 0 016 0z"/></svg>,
              label: "Address",
              value: "398, Ramkrishnapur Road, Near Jagadighata Market, Barasat, Kolkata - 700125, West Bengal, India",
              color: "#38bdf8",
            },
            {
              icon: <svg className="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.8}><path strokeLinecap="round" strokeLinejoin="round" d="M3 5a2 2 0 012-2h3.28a1 1 0 01.948.684l1.498 4.493a1 1 0 01-.502 1.21l-2.257 1.13a11.042 11.042 0 005.516 5.516l1.13-2.257a1 1 0 011.21-.502l4.493 1.498a1 1 0 01.684.949V19a2 2 0 01-2 2h-1C9.716 21 3 14.284 3 6V5z"/></svg>,
              label: "Phone",
              value: "+91 33 69010507\n+91 33 69010530",
              color: "#34d399",
            },
            {
              icon: <svg className="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.8}><path strokeLinecap="round" strokeLinejoin="round" d="M3 8l7.89 5.26a2 2 0 002.22 0L21 8M5 19h14a2 2 0 002-2V7a2 2 0 00-2-2H5a2 2 0 00-2 2v10a2 2 0 002 2z"/></svg>,
              label: "Email",
              value: "info@brainwareuniversity.ac.in\nadmission@brainwareuniversity.ac.in",
              color: "#818cf8",
            },
          ].map((c, i) => (
            <div key={i} className="relative p-6 rounded-xl border border-slate-800 bg-slate-900/50 hover:border-slate-700 transition-all duration-300 group">
              <div className="absolute top-0 left-0 right-0 h-px rounded-t-xl"
                style={{ background: `linear-gradient(to right, ${c.color}60, transparent)` }} />
              <div className="w-10 h-10 rounded-lg flex items-center justify-center mb-4 flex-shrink-0"
                style={{ background: `${c.color}18`, color: c.color, border: `1px solid ${c.color}30` }}>
                {c.icon}
              </div>
              <p className="text-slate-500 text-xs uppercase tracking-widest mb-2" style={{ fontFamily: "'DM Sans', sans-serif" }}>{c.label}</p>
              {c.value.split("\n").map((line, j) => (
                <p key={j} className="text-slate-200 text-sm leading-relaxed" style={{ fontFamily: "'DM Sans', sans-serif" }}>{line}</p>
              ))}
            </div>
          ))}
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
          {/* contact form */}
          <div className="p-6 rounded-xl border border-slate-800 bg-slate-900/50">
            <h2 className="text-white font-semibold text-lg mb-5 flex items-center gap-2" style={{ fontFamily: "'Syne', sans-serif" }}>
              <span className="w-1 h-4 rounded-full bg-cyan-500 inline-block" />
              Send us a Message
            </h2>
            <form className="space-y-4">
              <div className="grid grid-cols-2 gap-4">
                <div>
                  <label className="text-xs text-slate-500 uppercase tracking-wide block mb-1.5" style={{ fontFamily: "'DM Sans', sans-serif" }}>Name</label>
                  <input type="text" placeholder="Your name"
                    className="w-full px-3 py-2.5 rounded-lg border border-slate-800 bg-slate-900/60 text-slate-200 text-sm placeholder-slate-700 focus:outline-none focus:border-cyan-500/60 transition-all" />
                </div>
                <div>
                  <label className="text-xs text-slate-500 uppercase tracking-wide block mb-1.5" style={{ fontFamily: "'DM Sans', sans-serif" }}>Phone</label>
                  <input type="tel" placeholder="+91 XXXXX XXXXX"
                    className="w-full px-3 py-2.5 rounded-lg border border-slate-800 bg-slate-900/60 text-slate-200 text-sm placeholder-slate-700 focus:outline-none focus:border-cyan-500/60 transition-all" />
                </div>
              </div>
              <div>
                <label className="text-xs text-slate-500 uppercase tracking-wide block mb-1.5" style={{ fontFamily: "'DM Sans', sans-serif" }}>Email</label>
                <input type="email" placeholder="your@email.com"
                  className="w-full px-3 py-2.5 rounded-lg border border-slate-800 bg-slate-900/60 text-slate-200 text-sm placeholder-slate-700 focus:outline-none focus:border-cyan-500/60 transition-all" />
              </div>
              <div>
                <label className="text-xs text-slate-500 uppercase tracking-wide block mb-1.5" style={{ fontFamily: "'DM Sans', sans-serif" }}>Subject</label>
                <select className="w-full px-3 py-2.5 rounded-lg border border-slate-800 bg-slate-900/60 text-slate-400 text-sm focus:outline-none focus:border-cyan-500/60 transition-all cursor-pointer">
                  <option value="">Select a topic</option>
                  <option>Admission Inquiry</option>
                  <option>Academic Query</option>
                  <option>Fee Related</option>
                  <option>Student Portal Issue</option>
                  <option>Other</option>
                </select>
              </div>
              <div>
                <label className="text-xs text-slate-500 uppercase tracking-wide block mb-1.5" style={{ fontFamily: "'DM Sans', sans-serif" }}>Message</label>
                <textarea rows={4} placeholder="Write your message here..."
                  className="w-full px-3 py-2.5 rounded-lg border border-slate-800 bg-slate-900/60 text-slate-200 text-sm placeholder-slate-700 focus:outline-none focus:border-cyan-500/60 transition-all resize-none" />
              </div>
              <button type="submit"
                className="relative group w-full py-3 rounded-lg text-sm font-semibold text-white overflow-hidden"
                style={{ fontFamily: "'DM Sans', sans-serif" }}>
                <span className="absolute inset-0 rounded-lg" style={{ background: "linear-gradient(135deg, #0ea5e9, #6366f1)" }} />
                <span className="absolute inset-0 rounded-lg opacity-0 group-hover:opacity-100 transition-opacity"
                  style={{ background: "linear-gradient(135deg, #38bdf8, #818cf8)", boxShadow: "0 0 20px rgba(99,102,241,0.4)" }} />
                <span className="relative">Send Message</span>
              </button>
            </form>
          </div>

          {/* right side: map + quick links */}
          <div className="flex flex-col gap-6">
            {/* map embed */}
            <div className="rounded-xl border border-slate-800 overflow-hidden flex-1 min-h-[280px]">
              <iframe
                src="https://www.google.com/maps/embed?pb=!1m18!1m12!1m3!1d3681.234567890123!2d88.4617!3d22.5789!2m3!1f0!2f0!3f0!3m2!1i1024!2i768!4f13.1!3m3!1m2!1s0x0%3A0x0!2sBrainware+University!5e0!3m2!1sen!2sin!4v1234567890"
                width="100%" height="100%" style={{ border: 0, minHeight: "280px", filter: "invert(90%) hue-rotate(180deg)" }}
                allowFullScreen loading="lazy" referrerPolicy="no-referrer-when-downgrade"
              />
            </div>

            {/* quick links */}
            <div className="p-5 rounded-xl border border-slate-800 bg-slate-900/50">
              <h3 className="text-white font-semibold mb-3" style={{ fontFamily: "'Syne', sans-serif" }}>Quick Links</h3>
              <div className="grid grid-cols-2 gap-2">
                {[
                  { label: "Student Portal", href: "/login" },
                  { label: "Admissions",     href: "https://www.brainwareuniversity.ac.in/apply-now.php" },
                  { label: "Notices",        href: "/notices" },
                  { label: "Official Site",  href: "https://brainwareuniversity.ac.in", external: true },
                ].map((l, i) => (
                  <Link key={i} href={l.href} target={l.external ? "_blank" : undefined}
                    className="flex items-center gap-2 px-3 py-2 rounded-lg border border-slate-800 text-slate-400 hover:text-cyan-400 hover:border-cyan-500/30 transition-all text-xs"
                    style={{ fontFamily: "'DM Sans', sans-serif" }}>
                    <span className="w-1 h-1 rounded-full bg-current" />
                    {l.label}
                  </Link>
                ))}
              </div>
            </div>
          </div>
        </div>
      </div>
    </main>
  );
}
