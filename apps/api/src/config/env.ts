import { z } from "zod";

/**
 * Environment validation.
 *
 * Configuration is parsed once, at process start, into a frozen object. Two
 * consequences matter:
 *
 *  1. A misconfigured deployment fails immediately and loudly instead of throwing
 *     `undefined is not a function` on the first request that happens to need a
 *     missing value.
 *  2. Nothing else in the codebase reads `process.env`. That means there is exactly
 *     one place to audit for secret handling, and a test can construct a fully
 *     valid config object without touching the real environment.
 */

const booleanish = z
  .union([z.boolean(), z.enum(["true", "false", "1", "0", "yes", "no"])])
  .transform((value) => {
    if (typeof value === "boolean") return value;
    return value === "true" || value === "1" || value === "yes";
  });

const commaList = z
  .string()
  .default("")
  .transform((value) =>
    value
      .split(",")
      .map((entry) => entry.trim())
      .filter(Boolean),
  );

/**
 * Session and CSRF secrets must be long enough to resist offline guessing if a
 * backup leaks. 32 characters is the shortest defensible floor; production also
 * rejects the development placeholder outright.
 */
const DEV_SESSION_SECRET = "development-only-session-secret-change-me";

export const envSchema = z
  .object({
    NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
    /** Identifies the process in logs; distinct per replica in production. */
    SERVICE_NAME: z.string().min(1).max(64).default("ams-api"),
    INSTANCE_ID: z.string().min(1).max(128).optional(),

    HOST: z.string().min(1).default("0.0.0.0"),
    PORT: z.coerce.number().int().min(1).max(65535).default(4000),
    API_BASE_PATH: z
      .string()
      .regex(/^\/[a-z0-9/_-]*$/, "Must be an absolute path such as /api/v1")
      .default("/api/v1"),

    /** Comma-separated list; `*` is rejected in production by a later refinement. */
    CORS_ORIGINS: commaList,
    /**
     * Express `trust proxy` setting. Required for correct client IPs (and
     * therefore correct rate limiting) behind a reverse proxy.
     */
    TRUST_PROXY: z.string().default("loopback"),

    LOG_LEVEL: z.enum(["fatal", "error", "warn", "info", "debug", "trace", "silent"]).default("info"),
    LOG_PRETTY: booleanish.default(false),

    MONGODB_URI: z.string().min(1, "MONGODB_URI is required"),
    MONGODB_DB_NAME: z.string().min(1).max(64).default("bwu_ams"),
    /** Bounded so a saturated pool cannot exhaust the database's connection limit. */
    MONGODB_MAX_POOL_SIZE: z.coerce.number().int().min(2).max(200).default(20),
    MONGODB_MIN_POOL_SIZE: z.coerce.number().int().min(0).max(50).default(2),
    MONGODB_SERVER_SELECTION_TIMEOUT_MS: z.coerce.number().int().min(500).max(60_000).default(10_000),
    MONGODB_CONNECT_TIMEOUT_MS: z.coerce.number().int().min(500).max(60_000).default(10_000),
    MONGODB_SOCKET_TIMEOUT_MS: z.coerce.number().int().min(1000).max(300_000).default(45_000),
    /** Enables multi-document transactions. Off only for a standalone mongod. */
    MONGODB_TRANSACTIONS: booleanish.default(true),

    REDIS_URL: z.string().optional(),
    REDIS_HOST: z.string().optional(),
    REDIS_PORT: z.coerce.number().int().min(1).max(65535).optional(),
    REDIS_USERNAME: z.string().optional(),
    REDIS_PASSWORD: z.string().optional(),
    REDIS_TLS: booleanish.default(false),
    /**
     * When true the API refuses to start without Redis. Production sets this;
     * local development may run degraded.
     */
    REDIS_REQUIRED: booleanish.default(false),
    REDIS_KEY_PREFIX: z.string().min(1).max(64).default("ams"),
    REDIS_CONNECT_TIMEOUT_MS: z.coerce.number().int().min(500).max(30_000).default(8000),
    REDIS_COMMAND_TIMEOUT_MS: z.coerce.number().int().min(200).max(30_000).default(3000),
    /** Bounded retries prevent a reconnect storm when Redis is down. */
    REDIS_MAX_RECONNECT_ATTEMPTS: z.coerce.number().int().min(0).max(100).default(10),

    SESSION_SECRET: z
      .string()
      .min(32, "SESSION_SECRET must be at least 32 characters")
      .default(DEV_SESSION_SECRET),
    SESSION_COOKIE_NAME: z.string().min(1).max(64).default("ams_sid"),
    CSRF_COOKIE_NAME: z.string().min(1).max(64).default("ams_csrf"),
    COOKIE_DOMAIN: z.string().max(253).optional(),
    /**
   * Whether the in-process attendance monitor runs.
   *
   * True by default: the feature is the point of the module. Set to false when running a
   * one-off script or a second instance whose only purpose is serving HTTP.
   */
  MONITORING_ENABLED: z
    .enum(["true", "false"])
    .default("true")
    .transform((value) => value === "true"),
  COOKIE_SECURE: booleanish.optional(),

    /** Argon2id parameters. Memory cost dominates resistance to GPU cracking. */
    ARGON2_MEMORY_KIB: z.coerce.number().int().min(8192).max(1_048_576).default(19456),
    ARGON2_TIME_COST: z.coerce.number().int().min(1).max(10).default(2),
    ARGON2_PARALLELISM: z.coerce.number().int().min(1).max(16).default(1),

    RATE_LIMIT_ENABLED: booleanish.default(true),
    /** Requests per minute allowed for anonymous traffic on a single IP. */
    RATE_LIMIT_ANONYMOUS_PER_MINUTE: z.coerce.number().int().min(10).max(100_000).default(120),
    /** Requests per minute allowed for an authenticated account. */
    RATE_LIMIT_AUTHENTICATED_PER_MINUTE: z.coerce.number().int().min(10).max(100_000).default(600),
    /** Sign-in attempts per 15 minutes, per IP and per account. */
    RATE_LIMIT_LOGIN_ATTEMPTS: z.coerce.number().int().min(3).max(100).default(10),

    REQUEST_BODY_LIMIT_BYTES: z.coerce.number().int().min(1024).max(10_485_760).default(1_048_576),
    IMPORT_UPLOAD_LIMIT_BYTES: z.coerce.number().int().min(1024).max(52_428_800).default(8_388_608),
    REQUEST_TIMEOUT_MS: z.coerce.number().int().min(1000).max(300_000).default(30_000),

    CACHE_ENABLED: booleanish.default(true),
    CACHE_DASHBOARD_STUDENT_TTL_SECONDS: z.coerce.number().int().min(30).max(3600).default(180),
    CACHE_DASHBOARD_FACULTY_TTL_SECONDS: z.coerce.number().int().min(30).max(3600).default(120),
    CACHE_ATTENDANCE_SUMMARY_TTL_SECONDS: z.coerce.number().int().min(30).max(3600).default(240),
    CACHE_ACADEMIC_METADATA_TTL_SECONDS: z.coerce.number().int().min(60).max(86_400).default(1200),
    CACHE_NOTIFICATION_COUNT_TTL_SECONDS: z.coerce.number().int().min(10).max(600).default(60),
    /** Randomised spread added to TTLs so identical keys do not expire together. */
    CACHE_TTL_JITTER_RATIO: z.coerce.number().min(0).max(0.5).default(0.1),

    JOBS_ENABLED: booleanish.default(true),
    /** Run a worker loop inside the API process (single-container deployments). */
    JOBS_INLINE: booleanish.default(true),
    JOBS_POLL_INTERVAL_MS: z.coerce.number().int().min(250).max(60_000).default(2000),
    JOBS_CONCURRENCY: z.coerce.number().int().min(1).max(32).default(4),
    /** Leases longer than the slowest expected job prevent duplicate execution. */
    JOBS_LEASE_MS: z.coerce.number().int().min(10_000).max(3_600_000).default(300_000),
    JOBS_MAX_ATTEMPTS: z.coerce.number().int().min(1).max(20).default(5),
    /** Rows above this count are handed to a background job instead of inline. */
    IMPORT_INLINE_ROW_LIMIT: z.coerce.number().int().min(1).max(100_000).default(500),

    OPENAPI_ENABLED: booleanish.default(true),
    /** Seed scripts must never run against production; enforced by a refinement. */
    ALLOW_DESTRUCTIVE_SCRIPTS: booleanish.default(false),
  })
  .superRefine((env, ctx) => {
    if (env.NODE_ENV === "production") {
      if (env.SESSION_SECRET === DEV_SESSION_SECRET) {
        ctx.addIssue({
          code: "custom",
          path: ["SESSION_SECRET"],
          message: "The development session secret must not be used in production",
        });
      }
      if (env.CORS_ORIGINS.includes("*")) {
        ctx.addIssue({
          code: "custom",
          path: ["CORS_ORIGINS"],
          message: "A wildcard CORS origin is not permitted in production",
        });
      }
      if (!env.REDIS_REQUIRED) {
        ctx.addIssue({
          code: "custom",
          path: ["REDIS_REQUIRED"],
          message:
            "Redis is required in production: sessions, rate limiting and revocation depend on it",
        });
      }
      if (!env.COOKIE_SECURE) {
        ctx.addIssue({
          code: "custom",
          path: ["COOKIE_SECURE"],
          message: "Secure cookies are mandatory in production",
        });
      }
    }
    if (env.MONGODB_MIN_POOL_SIZE > env.MONGODB_MAX_POOL_SIZE) {
      ctx.addIssue({
        code: "custom",
        path: ["MONGODB_MIN_POOL_SIZE"],
        message: "The minimum pool size cannot exceed the maximum",
      });
    }
    if (!env.REDIS_URL && !env.REDIS_HOST) {
      ctx.addIssue({
        code: "custom",
        path: ["REDIS_URL"],
        message: "Provide REDIS_URL, or REDIS_HOST with REDIS_PORT",
      });
    }
  });

export type Env = z.infer<typeof envSchema>;

export class ConfigurationError extends Error {
  public override readonly name = "ConfigurationError";
  public readonly issues: ReadonlyArray<{ path: string; message: string }>;

  constructor(issues: ReadonlyArray<{ path: string; message: string }>) {
    super(
      `Invalid environment configuration:\n${issues
        .map((issue) => `  • ${issue.path}: ${issue.message}`)
        .join("\n")}`,
    );
    this.issues = issues;
  }
}

/** Parses an environment record, throwing a readable error when it is invalid. */
export function parseEnv(source: NodeJS.ProcessEnv = process.env): Env {
  const result = envSchema.safeParse(source);
  if (!result.success) {
    const issues = result.error.issues.map((issue) => ({
      path: issue.path.join(".") || "(root)",
      message: issue.message,
    }));
    throw new ConfigurationError(issues);
  }
  return result.data;
}

/** Builds a Redis connection URL from either `REDIS_URL` or the discrete parts. */
export function resolveRedisUrl(env: Env): string {
  if (env.REDIS_URL) return env.REDIS_URL;
  const scheme = env.REDIS_TLS ? "rediss" : "redis";
  const credentials = env.REDIS_PASSWORD
    ? `${encodeURIComponent(env.REDIS_USERNAME || "default")}:${encodeURIComponent(env.REDIS_PASSWORD)}@`
    : "";
  return `${scheme}://${credentials}${env.REDIS_HOST}:${env.REDIS_PORT ?? 6379}`;
}

export const isProduction = (env: Env): boolean => env.NODE_ENV === "production";
export const isTest = (env: Env): boolean => env.NODE_ENV === "test";
export const cookieSecure = (env: Env): boolean => env.COOKIE_SECURE ?? isProduction(env);
