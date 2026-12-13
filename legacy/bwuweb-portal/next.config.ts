import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // ── Security Headers ──────────────────────────────────────
  async headers() {
    return [
      {
        source: "/:path*",
        headers: [
          // blocks XSS by controlling which scripts can run
          {
            key: "Content-Security-Policy",
            value: [
              "default-src 'self'",
              "script-src 'self' 'unsafe-eval' 'unsafe-inline'",  // unsafe-eval needed for Next.js dev
              "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
              "font-src 'self' https://fonts.gstatic.com",
              "img-src 'self' data: blob: https://res.cloudinary.com",
              "connect-src 'self'",
              "frame-ancestors 'none'",         // blocks clickjacking
            ].join("; "),
          },
          // prevent MIME type sniffing
          {
            key: "X-Content-Type-Options",
            value: "nosniff",
          },
          // blocks clickjacking
          {
            key: "X-Frame-Options",
            value: "DENY",
          },
          // force HTTPS in production
          {
            key: "Strict-Transport-Security",
            value: "max-age=63072000; includeSubDomains; preload",
          },
          // stop referrer leaking auth URLs
          {
            key: "Referrer-Policy",
            value: "strict-origin-when-cross-origin",
          },
          // disable browser features we don't need
          {
            key: "Permissions-Policy",
            value: "camera=(), microphone=(), geolocation=()",
          },
          // XSS protection for older browsers
          {
            key: "X-XSS-Protection",
            value: "1; mode=block",
          },
        ],
      },
      // ── Block /api/auth/* from exposing info ──
      {
        source: "/api/auth/providers",
        headers: [
          { key: "Cache-Control", value: "no-store" },
        ],
      },
    ];
  },

  images: {
    remotePatterns: [{ protocol: "https", hostname: "res.cloudinary.com" }],
  },
};

export default nextConfig;
