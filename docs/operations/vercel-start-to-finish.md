# Deploying to Vercel — start to finish

Both the web app and the API run on Vercel, as **two separate projects from the same
repository**. This guide assumes both projects have been deleted and builds them again.

Verified locally before writing: the API's serverless entry signs in successfully
(`200`, session cookie issued) and rejects a wrong password (`401 INVALID_CREDENTIALS`).

---

## Before you start

Three things must already exist. Two of them you have.

| Thing | Status | Notes |
|---|---|---|
| MongoDB Atlas cluster | ✅ already used locally | Must be a replica set — Atlas is by default |
| Redis instance | ✅ already used locally | Redis Cloud, Upstash, anything with a URL |
| Repository with `pnpm-lock.yaml` pushed | ✅ verified tracked | `--frozen-lockfile` fails without it |

Open `apps/api/.env` and keep it visible — you will copy most of it into Vercel.

---

## Step 1 — Deploy the API project

**Vercel → Add New → Project → import your repository.**

This is the order that matters: the API first, because the web app needs its URL.

### Settings

| Field | Value | Why |
|---|---|---|
| Project name | `bwu-web-api` | becomes the URL you will use |
| **Root Directory** | **`apps/api`** | the single most important setting |
| Framework Preset | **Other** | it is not a Next.js app |
| Build Command | **leave empty** | `apps/api/vercel.json` supplies it |
| Install Command | **leave empty** | same |
| Output Directory | **leave empty** | same |

If Vercel pre-fills a build command from an earlier attempt, clear it. The repository's
`vercel.json` is the single source of truth for the build.

### Environment variables

Add every one of these. Values marked **change** must differ from your local file.

| Name | Value |
|---|---|
| `NODE_ENV` | `production` **change** |
| `SERVICE_NAME` | `ams-api` |
| `API_BASE_PATH` | `/api/v1` |
| `CORS_ORIGINS` | `https://bwu-web.vercel.app` |
| `TRUST_PROXY` | `true` |
| `LOG_LEVEL` | `info` |
| `LOG_PRETTY` | `false` **change** |
| `MONGODB_URI` | *copy from `apps/api/.env`* |
| `MONGODB_DB_NAME` | `ams_dev` |
| `MONGODB_MAX_POOL_SIZE` | `10` |
| `MONGODB_MIN_POOL_SIZE` | `0` |
| `REDIS_HOST` | *copy from `.env`* |
| `REDIS_PORT` | *copy from `.env`* |
| `REDIS_USERNAME` | *copy from `.env`* |
| `REDIS_PASSWORD` | *copy from `.env`* |
| `REDIS_REQUIRED` | `true` |
| `REDIS_KEY_PREFIX` | `ams:` |
| `SESSION_SECRET` | output of `openssl rand -base64 48` **change** |
| `COOKIE_SECURE` | `true` **change** |
| `CACHE_ENABLED` | `true` |
| `JOBS_ENABLED` | `true` |
| `JOBS_INLINE` | `true` |
| `OPENAPI_ENABLED` | `true` |
| `MONITORING_ENABLED` | `true` |
| `ALLOW_DESTRUCTIVE_SCRIPTS` | `false` |

**The API refuses to start** if `NODE_ENV=production` and `SESSION_SECRET` is the development
placeholder, CORS is a wildcard, `REDIS_REQUIRED=false`, or `COOKIE_SECURE=false`. Those four
refusals are deliberate.

Press **Deploy**.

### If the build fails

| Symptom in the log | Cause |
|---|---|
| `No package.json found` / builds instantly with no output | **Root Directory is not `apps/api`** |
| `ERR_PNPM_OUTDATED_LOCKFILE` | `pnpm-lock.yaml` is not committed or is stale — run `pnpm install` and push |
| `Cannot find module '@ams/contracts'` | the build command was overridden and lost the package build order |
| `Module not found: dist/serverless.js` | the build command did not run `@ams/api build` |
| `Using src/app.ts as the root entrypoint` / `/var/task/main.js` / `Cannot use import statement outside a module` | **Framework Preset is Node**, not Other. Choose **Other**; `vercel.json` also pins `"framework": null` |

---

## Step 2 — Verify the API before touching the web app

This step is not optional. Everything that goes wrong later is diagnosed here.

```bash
curl -i https://bwu-web-api.vercel.app/api/v1/auth/session
```

| Response | Meaning | Action |
|---|---|---|
| **`401 UNAUTHENTICATED`** | ✅ correct — the function started, reached Atlas and Redis, and answered | continue to step 3 |
| `404 DEPLOYMENT_NOT_FOUND` | the project does not exist at that name | check **Domains** in the project settings |
| `500` | the function started but a dependency failed | check **Deployments → Functions → Logs** |
| `504` | timeout | usually Redis unreachable; verify `REDIS_HOST` |
| `308` looping on itself | this is the **web** project, not the API | you set Root Directory wrong |

A working cold start takes 2–5 seconds. If the first call is slow and the second is fast,
that is normal serverless behaviour, not a fault.

Then check a real sign-in:

```bash
curl -i -X POST https://bwu-web-api.vercel.app/api/v1/auth/login \
  -H 'content-type: application/json' \
  -d '{"identifier":"bwubca24359@brainwareuniversity.ac.in","password":"AmsSeed!2026#Demo"}'
```

You want **`200`** with a `set-cookie` header.

---

## Step 3 — Deploy the web project

**Vercel → Add New → Project → import the same repository again.**

| Field | Value |
|---|---|
| Project name | `bwu-web` |
| **Root Directory** | **`apps/web`** |
| Framework Preset | Next.js |
| Build Command | **leave empty** — `apps/web/vercel.json` supplies it |

### Environment variable

| Name | Value |
|---|---|
| `API_ORIGIN` | `https://bwu-web-api.vercel.app` |

This is the **API** project's URL, not this project's. The build rejects the mistake:

```
Error: API_ORIGIN points at this deployment (bwu-web.vercel.app), which would forward
every /api/* request to itself and produce an infinite redirect loop.
```

Press **Deploy**.

---

## Step 4 — Verify the whole chain

```bash
curl -i https://bwu-web.vercel.app/api/v1/auth/session
```

| Response | Meaning |
|---|---|
| **`401 UNAUTHENTICATED`** | ✅ Vercel → proxy → API → Atlas → Redis, all working |
| `508 Infinite loop` | `API_ORIGIN` points at `bwu-web.vercel.app` |
| `308` looping | `API_ORIGIN` points at a host that does not exist |
| `404` | `API_ORIGIN` is wrong, or the rewrite was not rebuilt |
| `502` / `504` | the API function is failing — go back to step 2 |

---

## Step 5 — Sign in

Open <https://bwu-web.vercel.app>.

| Role | Identifier | Password |
|---|---|---|
| Student | `bwubca24359@brainwareuniversity.ac.in` or `BWU/BCA/24/359` | `AmsSeed!2026#Demo` |
| Faculty | `bwufaculty0123@brainwareuniversity.ac.in` | `AmsSeed!2026#Demo` |
| Registrar | `registrar@brainwareuniversity.ac.in` | `AmsSeed!2026#Demo` |

If sign-in fails with **`DEPENDENCY_UNAVAILABLE`**, read the API project's function logs.

| Log line | Cause |
|---|---|
| `MONGODB_URI: Invalid input: expected string, received undefined` | no production environment variables were added — complete step 1 and redeploy |
| `invalid IP address: true` (older build) | `TRUST_PROXY=true` was passed to Express as a string; the current code handles it, redeploy the latest commit |
| connection refused / timeout | the Redis or Atlas host, port, password or IP allowlist is wrong |

---

## What the repository already contains

You do not need to create any of this; it is committed.

| File | Purpose |
|---|---|
| `apps/api/vercel.json` | pins the Other preset, supplies build/install commands, and rewrites `/api/*` |
| `apps/api/api/index.mjs` | the single function entry — loads the built bundle |
| `apps/api/src/serverless.ts` | builds the Express app once per warm instance |
| `apps/web/vercel.json` | build/install commands for Next.js |
| `apps/web/next.config.ts` | the `/api/*` proxy, with build-time guards |

### Why the API is one function plus a rewrite

Vercel's file-system router does not implement Next.js-style catch-all filenames outside a
framework. `api/[...path].mjs` is read as a single dynamic segment: `/api/posts` reaches the
function, but `/api/v1/auth/session` is answered with Vercel's own 404 before the function
runs. The deployment therefore uses `api/index.mjs`, and `vercel.json` rewrites `/api/*` to
it with the original path captured in `__ams_path`. The entry rebuilds the URL before handing
the request to Express, so Express sees `/api/v1/auth/login` exactly as it does locally.

`vercel.json` also sets `"framework": null`. Without it, Vercel auto-detects the **Node**
preset from the `express` dependency, picks `src/app.ts` as a long-running server entrypoint,
ignores `api/`, and copies `dist/main.js` into a function where it is parsed as CommonJS —
the `Cannot use import statement outside a module` failure.

### Why there is no cron on Vercel

A serverless function has no process to hold a schedule, and Vercel's Hobby plan limits cron
to **once per day** — too coarse for a reminder due 15 minutes after a class. The attendance
monitor therefore runs on ordinary traffic, throttled to once every five minutes by a Redis
key and started after the response has been sent.

The consequence is honest and worth knowing: **nobody using the app means no reminders** —
and also nobody to notify. If you need clock-driven reminders, run the API on Render instead
(Option B in `vercel-deployment.md`), where the cron runs natively.

---

## Two things that will bite you

1. **Environment variables require a redeploy.** Adding `API_ORIGIN` does nothing to an
   existing deployment. Use **Deployments → ⋯ → Redeploy**, or push a commit.

2. **`API_ORIGIN` must not have a trailing slash.** Use
   `https://bwu-web-api.vercel.app`, not `https://bwu-web-api.vercel.app/`. The rewrite
   concatenates `/api/:path*` onto it, and a trailing slash produces `//api/…`, which Vercel
   answers with a redirect.

3. **The API base path is `/api/v1`, in that order.** `https://bwu-web-api.vercel.app/v1/api/`
   is the reverse and returns `404 NOT_FOUND`. Test with
   `https://bwu-web-api.vercel.app/api/v1/auth/session`; a working stack answers `401
   UNAUTHENTICATED`.

---

## When it is working

```
Browser
  │  https://bwu-web.vercel.app/dashboard
  ▼
Next.js on Vercel ──/api/*──▶ https://bwu-web-api.vercel.app/api/v1/*
                                      │
                                      ├─▶ MongoDB Atlas
                                      └─▶ Redis (sessions, cache, throttles)
```

The session cookie is set by the API but delivered through the web origin, so the browser
treats it as first-party. That is why the proxy exists and why it is not optional: without it
the cookie would be third-party and `SameSite=Lax` would refuse to send it.