import type { NextConfig } from "next";

/**
 * Next.js configuration for the AMS web client.
 *
 * Three decisions are worth stating explicitly.
 *
 * 1. **The API is proxied, not called cross-origin.** The browser only ever
 *    addresses its own origin (`/api/v1/...`); `rewrites()` forwards those
 *    requests to `API_ORIGIN`. That keeps the session cookie first-party, removes
 *    CORS from the browser path entirely, and means the cookie can stay
 *    `SameSite=Lax` + `HttpOnly` without a credentialed cross-site setup.
 *
 * 2. **`output: "standalone"`.** The deployable artefact is a self-contained
 *    server bundle with only the node_modules it actually needs, which is what
 *    the container image copies. Without it the image would have to ship the
 *    whole monorepo `node_modules`.
 *
 * 3. **Content Security Policy.** The API can send `default-src 'none'` because
 *    it only ever returns JSON. A rendered application cannot: it needs its own
 *    scripts and styles. The policy below is the tightest one that still works:
 *    no remote origins at all, fonts self-hosted by `next/font`, images limited
 *    to this origin plus data/blob URLs.
 *
 *    `script-src` includes `'unsafe-inline'` for exactly one reason: the
 *    pre-paint theme script in the root layout must run before the first frame,
 *    and a nonce would require per-request middleware plus dynamic rendering of
 *    every route. The mitigating controls are that no API payload or user input is
 *    ever rendered with `dangerouslySetInnerHTML` (the single use is a compile-time
 *    constant in `app/layout.tsx`), no third-party scripts are loaded, and all API
 *    data is rendered as text nodes, which React escapes. A per-request nonce is
 *    the documented upgrade path and is recorded in the report as the remaining
 *    hardening step.
 */
const API_ORIGIN = process.env.API_ORIGIN ?? "http://127.0.0.1:4000";

const contentSecurityPolicy = [
  "default-src 'self'",
  "base-uri 'self'",
  "form-action 'self'",
  "frame-ancestors 'none'",
  "object-src 'none'",
  // Next injects its runtime bootstrap and the theme script inline; Radix sets
  // inline `style` attributes for positioning, which `style-src-attr` governs.
  //
  // `'unsafe-eval'` is added **in development only**. React 19 uses `eval()` in the
  // development build to reconstruct callstacks, and Next's dev server relies on it;
  // without it the bundle throws, hydration never completes, and — as observed while
  // verifying this page — the sign-in form falls back to a native submit. Production
  // React never calls `eval`, so the production policy keeps it excluded.
  process.env.NODE_ENV === "production"
    ? "script-src 'self' 'unsafe-inline'"
    : "script-src 'self' 'unsafe-inline' 'unsafe-eval'",
  "style-src 'self' 'unsafe-inline'",
  // `next/font` self-hosts Geist, so no external font origin is needed.
  "font-src 'self' data:",
  "img-src 'self' data: blob:",
  // Every network call is same-origin: the API goes through the rewrite below.
  "connect-src 'self'",
  "manifest-src 'self'",
  "worker-src 'self' blob:",
].join("; ");

const securityHeaders = [
  { key: "Content-Security-Policy", value: contentSecurityPolicy },
  { key: "X-Content-Type-Options", value: "nosniff" },
  { key: "X-Frame-Options", value: "DENY" },
  { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
  {
    key: "Permissions-Policy",
    value: "camera=(), microphone=(), geolocation=(), payment=(), usb=()",
  },
  { key: "Cross-Origin-Opener-Policy", value: "same-origin" },
  { key: "X-DNS-Prefetch-Control", value: "off" },
];

// HSTS is only meaningful over TLS; sending it from a local HTTP dev server would
// pin the developer's browser to HTTPS for `localhost`.
if (process.env.NODE_ENV === "production") {
  securityHeaders.push({
    key: "Strict-Transport-Security",
    value: "max-age=63072000; includeSubDomains; preload",
  });
}

const nextConfig: NextConfig = {
  output: "standalone",
  reactStrictMode: true,
  poweredByHeader: false,
  /**
   * The shared packages are built to JavaScript by `tsup` before the application
   * builds, so Next consumes their `dist` output and does not transpile them. Listing
   * them here instead caused Next to resolve their TypeScript *sources*, which then
   * failed at runtime because those sources expect the application's JSX settings.
   */
  transpilePackages: [],

  async rewrites() {
    return [
      {
        source: "/api/:path*",
        destination: `${API_ORIGIN}/api/:path*`,
      },
    ];
  },

  async headers() {
    return [{ source: "/:path*", headers: securityHeaders }];
  },
};

export default nextConfig;
