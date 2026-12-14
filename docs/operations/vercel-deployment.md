# Deploying to Vercel

Two ways to host this project, and the choice matters:

| Option | API host | When to use |
|---|---|---|
| **A — both on Vercel** | A second Vercel project, as a serverless function | You want everything on one platform. Start here. |
| **B — API elsewhere** | Render / Railway / Fly | You want the API as a long-running process. Simpler, and cron works natively. |

Option A is documented first because it is what most students will do.

---

# Option A — everything on Vercel

Two Vercel projects, deployed from the **same repository**.

## Project 1: the API

**Vercel → Add New → Project → import the repository.**

| Setting | Value |
|---|---|
| Project name | `bwu-api` |
| Root Directory | `apps/api` |
| Framework Preset | **Other** |
| Build Command | *leave blank* — `apps/api/vercel.json` supplies it |
| Install Command | *leave blank* — supplied by `vercel.json` |
| Output Directory | *leave blank* |

`apps/api/vercel.json` pins the **Other** preset with `"framework": null`, supplies the
build and install commands, and rewrites every `/api/*` request to the single function
`api/index.mjs`, which loads the built bundle. A bracket catch-all (`api/[...path].mjs`)
does not work outside Next.js: Vercel reads it as one path segment, so deeper routes such
as `/api/v1/auth/session` are answered with Vercel's own 404 before the function runs.

The `public/` directory contains only a placeholder `robots.txt`: Vercel's **Other**
preset requires a non-empty static output directory even when the deployment is
functions-only, and fails with `STATIC_BUILD_NO_OUT_DIR` if it is missing.

### Environment variables for the API project

Copy your local `apps/api/.env` and change the four marked values:

```
NODE_ENV=production                    ← change (must not be development)
SERVICE_NAME=ams-api
HOST=0.0.0.0
PORT=4000
API_BASE_PATH=/api/v1
CORS_ORIGINS=https://bwu-web.vercel.app
TRUST_PROXY=true
LOG_LEVEL=info
LOG_PRETTY=false                       ← change (no colour in a log drain)

MONGODB_URI=<from your .env>
MONGODB_DB_NAME=ams_dev
MONGODB_MAX_POOL_SIZE=10
MONGODB_MIN_POOL_SIZE=0

REDIS_HOST=<from your .env>
REDIS_PORT=<from your .env>
REDIS_USERNAME=<from your .env>
REDIS_PASSWORD=<from your .env>
REDIS_REQUIRED=true
REDIS_KEY_PREFIX=ams:

SESSION_SECRET=<openssl rand -base64 48>   ← change; the dev value is refused in production
COOKIE_SECURE=true                          ← change
COOKIE_SAMESITE=lax

CACHE_ENABLED=true
JOBS_ENABLED=true
JOBS_INLINE=true
OPENAPI_ENABLED=true
MONITORING_ENABLED=true
ALLOW_DESTRUCTIVE_SCRIPTS=false
```

Add these under **Vercel → Project → Settings → Environment Variables → Production**.
They are not read from the repository. Adding or changing one does not affect an existing
deployment, so redeploy afterwards (or use **Deployments → ⋯ → Redeploy**).

The API **refuses to start** in production with the development session secret, a wildcard
CORS origin, `REDIS_REQUIRED=false`, or `COOKIE_SECURE=false`. Those four are deliberate: they
are the mistakes that turn a demo into an incident.

Deploy, then copy the URL — for example `https://bwu-api.vercel.app`.

### Verify the API

```bash
curl -i https://bwu-api.vercel.app/api/v1/auth/session
# HTTP/1.1 401  {"error":{"code":"UNAUTHENTICATED", ...}}
```

**A 401 is success.** It proves the function started, connected to Atlas and Redis, and
answered through the whole stack.

## Project 2: the web app

**Vercel → Add New → Project → import the same repository again.**

| Setting | Value |
|---|---|
| Project name | `bwu-web` |
| Root Directory | `apps/web` |
| Framework Preset | Next.js |
| Build Command | *leave blank* — supplied by `apps/web/vercel.json` |

### Environment variable

| Name | Value |
|---|---|
| `API_ORIGIN` | `https://bwu-api.vercel.app` — the **API** project, not this one |

Redeploy after adding it; environment changes do not apply to an existing build.

### Verify the whole chain

```bash
curl -i https://bwu-web.vercel.app/api/v1/auth/session
# 401 UNAUTHENTICATED = the proxy found the API
# 508 Infinite loop   = API_ORIGIN points at this project (see below)
# 404                 = API_ORIGIN points at nothing
```

Then sign in with the seeded accounts.

## What changed to make the API serverless

Four things, all of them consequences of having no long-lived process:

1. **A serverless entry.** `src/serverless.ts` builds the Express app once per warm instance
   and hands it to the platform. `main.ts` is unchanged and still used for local development
   and for Option B. Importing `main.ts` in a function would open a database connection per
   cold start and leak it.

2. **The cron scheduler is replaced by an opportunistic trigger.** A function has no process
   to hold a schedule, and Vercel's Hobby plan limits cron to **once per day** — far too
   coarse for a reminder due 15 minutes after a class. The monitoring pass therefore runs on
   ordinary traffic, throttled to once every five minutes by a Redis key. This suits the
   workload: the person most likely to trigger the pass is the person it serves, and the pass
   is idempotent, so a late or repeated run is harmless.

3. **Connection reuse is mandatory.** MongoDB and Redis clients are memoised in a module-level
   promise, so concurrent requests during a cold start share one initialisation instead of
   each opening their own. Without this, a handful of simultaneous users exhausts Atlas's
   connection limit.

4. **A failed cold start is not memoised.** If the database is briefly unreachable, the
   rejected promise is discarded so the next request retries rather than inheriting a stale
   error for the life of the instance.

## Limitations of Option A

| Limitation | Effect |
|---|---|
| Cold starts | The first request after idle takes 2–5 seconds |
| `maxDuration` | The monitoring pass takes ~20 s; the function allows 60 s. On the Hobby plan the ceiling is 60 s, so this fits — but a much larger dataset would not |
| No true background work | Notifications are generated on traffic, not on a wall clock. Nobody using the app means no reminders — and also nobody to notify |
| Cron (optional) | A Vercel Cron entry can drive a pass daily on Hobby, or every 5 minutes on Pro |

If any of those matter, use Option B.

---

# Option B — API on Render, web on Vercel

The web app deploys to Vercel. **The API does not.** This section explains why, and the
three environment variables that make it work.

---

## Why the API is better as a long-running process

The API is a long-running Express process that holds:

- a **MongoDB connection pool**, opened once at boot and reused,
- a **Redis connection** for sessions, caching and rate limiting,
- a **node-cron scheduler** that runs the attendance monitor every five minutes in-process.

None of those survive in a serverless function, which starts per request and is frozen
between them. A cron schedule in particular cannot exist inside one. Attempting it produces a
new database connection per request until the cluster refuses them, and sessions that vanish
between invocations.

So the deployment is two pieces:

| Piece | Where | Why |
|---|---|---|
| `apps/web` (Next.js) | **Vercel** | Static assets and server rendering — exactly what Vercel is for |
| `apps/api` (Express) | **Render / Railway / Fly.io** | A long-running process with persistent connections |
| MongoDB | **Atlas** | Must be a replica set (transactions) |
| Redis | **Upstash / Redis Cloud** | Sessions, cache, rate limiting |

---

## The three environment variables

### On Vercel (the web app)

| Variable | Value | Required |
|---|---|---|
| `API_ORIGIN` | The API's public URL, e.g. `https://ams-api.onrender.com` | **Yes** |

That is the only one the web app needs. The build **fails** without it, and fails with an
explanation if it is set to something that cannot work.

### On your API host (Render / Railway / Fly)

Copy `apps/api/.env` and change these:

| Variable | Production value |
|---|---|
| `NODE_ENV` | `production` |
| `MONGODB_URI` | Your Atlas connection string |
| `MONGODB_DB_NAME` | `ams` |
| `REDIS_URL` | Your Redis URL (`rediss://…` for TLS) |
| `REDIS_REQUIRED` | `true` |
| `SESSION_SECRET` | `openssl rand -base64 48` — **not** the development placeholder |
| `COOKIE_SECURE` | `true` |
| `CORS_ORIGINS` | Your Vercel URL, e.g. `https://ams-demo.vercel.app` |
| `TRUST_PROXY` | `true` |
| `MONITORING_ENABLED` | `true` |
| `API_BASE_PATH` | `/api/v1` |

The API refuses to start in production if the session secret is the development placeholder,
if CORS is a wildcard, if Redis is not required, or if cookies are not secure. Those refusals
are deliberate — they are the four mistakes that turn a demo into an incident.

---

## The 508 Infinite loop, specifically

Vercel returns:

```json
{"error": {"code": "508", "message": "Infinite loop detected"}}
```

when a request is rewritten to a URL that resolves back to the same route. The usual cause
here is:

```
API_ORIGIN=https://your-app.vercel.app     ← the app's own domain
```

The web app forwards `/api/*` to `API_ORIGIN` so the session cookie stays first-party. If
that value is the app itself, `/api/v1/auth/login` forwards to `/api/v1/auth/login` on the
same deployment, forever. Vercel notices and answers 508 on the first API call — which is the
sign-in attempt, so it looks like a login bug.

`next.config.ts` now refuses to build in that configuration:

```
Error: API_ORIGIN points at this deployment (your-app.vercel.app), which would forward every
/api/* request to itself and produce an infinite redirect loop. It must point at the
separately deployed API server.
```

It also refuses a missing origin and a `localhost` origin in a production build, because both
produce a deployment that cannot serve a single API call.

**A second cause existed and is fixed.** The rewrite was previously disabled whenever
`process.env.VERCEL` was set, on the assumption that the API would be served from the same
deployment. It never is — see above. With the rewrite disabled, `/api/v1/auth/login` matched
no route at all and never reached the API.

---

## Deploying the API to Render

1. New **Web Service**, connect the repository.
2. Root directory: repository root (it is a pnpm workspace).
3. Build command:

   ```bash
   corepack enable && pnpm install --frozen-lockfile && pnpm --filter @ams/contracts build \
     && pnpm --filter @ams/domain build && pnpm --filter @ams/ui build \
     && pnpm --filter @ams/api build
   ```

4. Start command:

   ```bash
   node apps/api/dist/main.js
   ```

5. Health check path: `/health`
6. Add the environment variables from the table above.
7. After the first deploy, run the index and seed steps once from the shell:

   ```bash
   pnpm --filter @ams/api db:indexes
   pnpm --filter @ams/api seed -- --reset
   ```

8. Copy the service URL — that is your `API_ORIGIN`.

---

## Deploying the web app to Vercel

1. Import the repository. Vercel detects the pnpm workspace.
2. **Root directory**: `apps/web`
3. Install command: `cd ../.. && pnpm install --frozen-lockfile`
4. Build command: `cd ../.. && pnpm --filter @ams/contracts build && pnpm --filter @ams/domain build && pnpm --filter @ams/ui build && pnpm --filter @ams/web build`
5. Environment variable: `API_ORIGIN` = your Render URL.
6. Deploy.

The three shared packages must be built before the web app, because the web app imports their
`dist/` output rather than their TypeScript source.

---

## Verifying a deployment

```bash
# The API answers directly
curl https://your-api.onrender.com/health

# The web app proxies to it — this is the path the browser uses
curl -i https://your-app.vercel.app/api/v1/auth/session
# 401 UNAUTHENTICATED is the correct answer; a 404 or 508 is not
```

A `401` proves the whole chain works: Vercel → rewrite → API → MongoDB.

---

## Why sign-in needs a first-party cookie

The session cookie is `HttpOnly` and `SameSite=Lax`. It is set by the API but delivered
through the Vercel origin, so the browser treats it as first-party. Without the rewrite, the
browser would be calling the API's domain directly, the cookie would be third-party, and
`SameSite=Lax` would refuse to send it — which fails in a way that looks like the session
randomly disappearing.

This is why the rewrite is not optional, and why `API_ORIGIN` must be the API rather than the
app.
