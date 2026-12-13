import type { NextConfig } from "next";

/**
 * Where the API actually lives.
 *
 * ## The two ways this misconfigures, and why the build refuses both
 *
 * The browser only ever calls its own origin (`/api/...`); the Next server forwards those
 * requests to `API_ORIGIN`. That indirection exists so the session cookie stays first-party
 * and there is no CORS in the browser path.
 *
 * It has one failure mode that is very hard to read from the symptom:
 *
 *   If `API_ORIGIN` points at the **same host serving this app**, every `/api/*` request is
 *   forwarded to itself, forever. Vercel detects the cycle and answers **508 Infinite loop
 *   detected** — a status that says nothing about the actual mistake, and which appears on
 *   the first API call, so it looks like a login bug.
 *
 * Pointing it at localhost in production fails differently but equally opaquely: every API
 * call times out or is refused, and the sign-in form reports a network error.
 *
 * Both are therefore rejected at build time, with the value and the reason, rather than
 * shipping a deployment that cannot work.
 */
/**
 * A trailing slash would produce `//api/...` when concatenated onto the rewrite destination,
 * which Vercel answers with a redirect rather than forwarding the request. Trimming is
 * friendlier than rejecting, because the value is otherwise correct.
 */
const RAW_API_ORIGIN = (process.env.API_ORIGIN ?? null)?.replace(/\/+$/, "") ?? null;
const IS_PRODUCTION_BUILD = process.env.NODE_ENV === "production";

/**
 * Whether this build is for a hosted platform rather than a local production run.
 *
 * `next build && next start` on a laptop also runs with `NODE_ENV=production`, and pointing
 * `API_ORIGIN` at `127.0.0.1:4000` is exactly right there. Rejecting localhost
 * unconditionally would break the only way the production build can be tested before it is
 * deployed. The platform variables are what distinguish the two cases.
 */
const IS_HOSTED_BUILD = Boolean(
  process.env.VERCEL ||
    process.env.RENDER ||
    process.env.FLY_APP_NAME ||
    process.env.DYNO ||
    process.env.NETLIFY,
);
const API_ORIGIN = RAW_API_ORIGIN ?? "http://127.0.0.1:4000";

if (IS_PRODUCTION_BUILD) {
  if (!RAW_API_ORIGIN) {
    throw new Error(
      "API_ORIGIN is not set. The web app forwards /api/* to the API server, so it must be " +
        "configured. Set API_ORIGIN to the API's public URL, e.g. https://ams-api.onrender.com",
    );
  }

  /**
   * A self-referential origin is the infinite-loop case. The deployment's own hostnames are
   * known at build time, so it can be caught here rather than discovered in production.
   */
  const ownHosts = [process.env.VERCEL_URL, process.env.VERCEL_PROJECT_PRODUCTION_URL]
    .filter((value): value is string => typeof value === "string" && value.length > 0)
    .map((value) => value.replace(/^https?:\/\//, ""));

  const originHost = (() => {
    try {
      return new URL(API_ORIGIN).host;
    } catch {
      throw new Error(`API_ORIGIN is not a valid URL: ${API_ORIGIN}`);
    }
  })();

  if (ownHosts.includes(originHost)) {
    throw new Error(
      `API_ORIGIN points at this deployment (${originHost}), which would forward every /api/* ` +
        "request to itself and produce an infinite redirect loop. It must point at the " +
        "separately deployed API server.",
    );
  }

  if (IS_HOSTED_BUILD && /^https?:\/\/(127\.0\.0\.1|localhost)/.test(API_ORIGIN)) {
    throw new Error(
      `API_ORIGIN is ${API_ORIGIN}, which is unreachable from this hosting platform. ` +
        "Set it to the API's public URL.",
    );
  }
}

const contentSecurityPolicy = [
  "default-src 'self'",
  "base-uri 'self'",
  "form-action 'self'",
  "frame-ancestors 'none'",
  "object-src 'none'",
  process.env.NODE_ENV === "production"
    ? "script-src 'self' 'unsafe-inline'"
    : "script-src 'self' 'unsafe-inline' 'unsafe-eval'",
  "style-src 'self' 'unsafe-inline'",
  "font-src 'self' data:",
  "img-src 'self' data: blob:",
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
  transpilePackages: [],

  /**
   * The API proxy.
   *
   * Deliberately **not** conditional on the platform. An earlier version disabled this on
   * Vercel, on the assumption that the API would be served from the same deployment — but the
   * API is a long-running Express process with MongoDB and Redis connections, which a
   * serverless function cannot host. It always runs elsewhere, so this proxy is always
   * needed.
   *
   * With it disabled, `/api/v1/auth/login` matched no route and the sign-in attempt failed
   * without ever reaching the API.
   */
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
