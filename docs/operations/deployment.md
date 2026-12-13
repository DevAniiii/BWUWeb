# Deployment

**Status:** mostly **verified**. The Compose stack, the Redis configuration, the nginx
entry point, the Dockerfiles, the container entrypoint and the backup/restore scripts are
all present under `infrastructure/` and were read directly. Two referenced artefacts are
**missing**: `infrastructure/docker/docker-compose.prod.yml` and `infrastructure/README.md`
(and the `infrastructure/docker/secrets/` directory it implies). The application's
`dist/main.js` entry point is also not implemented yet, so the `api` and `worker`
containers cannot currently start. See [KNOWN-LIMITATIONS.md](../KNOWN-LIMITATIONS.md).

## 1. Target topology

```mermaid
flowchart TB
    subgraph host["Docker host — Compose project 'university-ams'"]
        subgraph edge["Edge — profile 'proxy'"]
            Nginx["nginx:1.27-alpine<br/>published on 8080 (dev)<br/>/healthz, /api/, /health, /docs, /"]
        end
        subgraph application["Application"]
            Web["web — Next.js 16 standalone<br/>internal :3000, published 3000"]
            Api["api — Express 5<br/>internal :4000, published 4000"]
            Worker["worker — background processor<br/>no published port"]
        end
        subgraph data["Data"]
            Mongo[("mongo:8.0<br/>replica set rs0, keyFile auth<br/>published 27017 (DEV ONLY)")]
            Redis[("redis:8<br/>noeviction, AOF everysec<br/>published 6379 (DEV ONLY)")]
        end
        Init["mongo-init (one-shot)<br/>rs.initiate, wait for PRIMARY,<br/>create the application user"]
        V1[("mongo-data")]
        V2[("mongo-keyfile")]
        V3[("redis-data")]
    end

    Nginx -->|"/api/ /health /docs"| Api
    Nginx -->|"/"| Web
    Api --> Mongo
    Api --> Redis
    Worker --> Mongo
    Worker --> Redis
    Init --> Mongo
    Mongo --> V1
    Mongo --> V2
    Redis --> V3
```

Properties this topology provides:

- **One origin.** The browser talks only to nginx, so the session cookie is sent on every
  API call with no cross-origin complexity. CORS remains a closed allow-list for
  exceptional direct access.
- **The data tier is published in development and must not be in production.** The Compose
  header states this explicitly, and `docker-compose.prod.yml` is supposed to reset the
  `ports` lists. That file does not exist yet.
- **Stateless API replicas.** Session, cache, rate-limit and idempotency state is in Redis,
  so replicas can be added behind nginx without sticky routing.
- **A single-node MongoDB replica set**, which exists so multi-document transactions work.
  It is **not** a high-availability configuration — see
  [backup-recovery.md](backup-recovery.md) §4.

## 2. Local Docker Compose

Verified from `infrastructure/docker/docker-compose.yml`.

| Service | Image / build | Published | Depends on | Notes |
| --- | --- | --- | --- | --- |
| `mongo` | `mongo:8.0` | `${MONGO_PORT:-27017}` **(dev only)** | — | `--replSet=rs0 --keyFile`, WiredTiger cache capped at 0.5 GiB. A 512-byte keyFile is generated into the `mongo-keyfile` volume on first start; MongoDB requires it once access control is enabled, so replica-set members can authenticate to each other. Healthcheck is credential-free and tests `db.hello().isWritablePrimary` |
| `mongo-init` | `mongo:8.0`, one-shot | — | `mongo` healthy | Mounts `infrastructure/scripts/init-mongo-replica.sh`. Runs `rs.initiate()`, waits for PRIMARY, then creates the **application user** derived from `MONGODB_URI`, so the credentials created here always match the ones the API connects with. Idempotent, so it is safe on every `up` |
| `redis` | `redis:8` | `${REDIS_PORT:-6379}` **(dev only)** | — | Password supplied with `--requirepass` on the command line so it never lands in the config file. Healthcheck is an authenticated `PING`. Configuration mounted from `infrastructure/docker/redis/redis.conf` |
| `api` | `Dockerfile.api` | `${API_PORT:-4000}` | `mongo` healthy, `mongo-init` completed, `redis` healthy | Command is `/usr/local/bin/wait-for mongo:27017 redis:6379 -- node dist/main.js`. `JOBS_INLINE=false`, because a dedicated worker exists in this stack |
| `worker` | `Dockerfile.worker` | — | as `api` | `SERVICE_NAME=ams-worker`, `JOBS_INLINE=false` |
| `web` | `Dockerfile.web` | `${WEB_PORT:-3000}` | `api` healthy | `API_ORIGIN=http://api:4000` is the server-side origin used by Next rewrites and SSR, so it must resolve inside the Compose network |
| `nginx` | `nginx:1.27-alpine` | `${NGINX_HTTP_PORT:-8080}` → 80 | `api` and `web` healthy | **Behind the `proxy` profile**, so it is not started by a bare `up`. Healthcheck is `GET /healthz` |

Named volumes: `mongo-data`, `mongo-keyfile`, `redis-data`. They are named volumes, not
host paths; inspect with `docker volume inspect university-ams_mongo-data`. Renaming a
volume starts from empty data and leaves the old volume behind.

Workflow, using the scripts declared in the root `package.json`:

```bash
pnpm install
cp infrastructure/docker/.env.example infrastructure/docker/.env   # then edit
pnpm docker:up                      # docker compose ... up -d
docker compose -f infrastructure/docker/docker-compose.yml --profile proxy up -d
pnpm db:indexes                     # explicit index creation
pnpm seed                           # synthetic data only
pnpm docker:logs
pnpm docker:down
```

`infrastructure/docker/.env` is git-ignored (the `.env` pattern in the root `.gitignore`
matches at any depth), and the stack also starts without it because every value has a
development default built into the Compose file.

### 2.1 The Redis policy differs from production, deliberately

Verified in `infrastructure/docker/redis/redis.conf`: the local stack runs
`maxmemory-policy noeviction` with `maxmemory 1gb`, `appendonly yes` and
`appendfsync everysec`. The file states the reasoning: the managed instance offered for
this project is `volatile-lru` and immutable, and locally a full instance should fail
writes loudly rather than silently discarding a session or a cache entry.

Two consequences, both stated in the config file itself:

- **A local capacity test does not predict production.** A full managed instance degrades
  by evicting keys that carry a TTL; the local instance rejects writes. Load-test against
  the real policy before trusting local capacity numbers.
- **`appendonly yes` is a local durability choice.** It does not change the architecture:
  no academic fact lives only in Redis. See [adr/0006](../adr/0006-redis-responsibilities.md)
  and — for the contradiction between this file's "durable job queue" comment and ADR 0007 —
  [KNOWN-LIMITATIONS.md](../KNOWN-LIMITATIONS.md).

### 2.2 The API image

Verified from `infrastructure/docker/Dockerfile.api`:

| Stage | Purpose |
| --- | --- |
| `base` | `node:22-bookworm-slim`, pnpm 10.34.9 activated through corepack |
| `deps` | Lockfile, workspace manifests and `pnpm install --frozen-lockfile`, with the pnpm store as a BuildKit cache mount |
| `build` | `pnpm --filter "@ams/api..." --if-present build` produces `apps/api/dist/main.js` through `tsup` |
| `prod-deps` | `pnpm deploy --prod`, producing a self-contained dependency tree with no symlinks escaping the directory |
| `runtime` | dist plus production dependencies only, non-root `node` user, `EXPOSE 4000`, `ENTRYPOINT ["/usr/local/bin/ams-entrypoint"]`, `CMD ["node", "dist/main.js"]` |

Two decisions worth knowing: **Debian rather than Alpine**, because `@node-rs/argon2`
ships prebuilt glibc binaries and the image must not depend on musl builds existing for the
pinned version; and **the deps stage copies the manifest of every workspace package**,
because `pnpm install --frozen-lockfile` verifies the lockfile against the whole workspace
and a missing importer fails the build.

The runtime entrypoint, `infrastructure/docker/entrypoint.sh`, resolves `<VAR>_FILE` secrets
into their environment variables before `exec`-ing the command. It reads
`SESSION_SECRET`, `MONGODB_URI`, `MONGODB_ADMIN_URI`, `REDIS_URL`, `REDIS_PASSWORD`,
`REDIS_USERNAME`, `CORS_ORIGINS`, `API_ORIGIN`, `MONGO_INITDB_ROOT_USERNAME` and
`MONGO_INITDB_ROOT_PASSWORD`, plus anything listed in `AMS_SECRET_VARS`. The environment
variable wins over its `_FILE` counterpart (with a warning), and a `_FILE` that points at a
missing file is **fatal** — silently starting without a secret is worse than refusing to
start.

## 3. Production overlay

`infrastructure/docker/.env.example` documents the intended production invocation:

```bash
docker compose \
  -f infrastructure/docker/docker-compose.yml \
  -f infrastructure/docker/docker-compose.prod.yml \
  --env-file infrastructure/docker/.env.production up -d
```

**`docker-compose.prod.yml` does not exist yet.** The changes it must make are:

| Change | Reason |
| --- | --- |
| Reset `ports` on `mongo` and `redis` to nothing | The data tier must not be reachable from the host or the network. This is the single most important overlay change. |
| Put the data services on an internal-only network | Defence in depth beyond removing the published port |
| `NODE_ENV=production` | Enables the production refinements and disables `autoIndex` |
| `REDIS_REQUIRED=true` | Sessions, rate limiting and revocation depend on Redis; a production configuration without it is rejected at boot |
| `COOKIE_SECURE=true` | Mandatory in production; the refinement rejects `false` |
| `CORS_ORIGINS` set to the real origin, never `*` | The refinement rejects a wildcard |
| Secrets from files via `SESSION_SECRET_FILE`, `MONGODB_URI_FILE`, `REDIS_PASSWORD_FILE` | The entrypoint already resolves these; the config file should not carry a secret |
| `ALLOW_DESTRUCTIVE_SCRIPTS=false` | Seed and reset scripts must not run against production |
| `LOG_PRETTY=false`, `LOG_LEVEL=info`, distinct `INSTANCE_ID` per replica | JSON logs for the aggregator, per-replica attribution |
| `stop_grace_period` on `api` and `worker` above `REQUEST_TIMEOUT_MS` | A `SIGTERM` followed too soon by `SIGKILL` cuts off in-flight requests |
| MongoDB authentication with a database-scoped application user | The application user is already database-scoped; the root user must not be used by the application |
| Enable the TLS server block in `nginx.conf` | See §5 |

Related missing artefacts, all referenced by files that do exist: `infrastructure/README.md`
(referenced by all three maintenance scripts' error messages) and
`infrastructure/docker/secrets/` (implied by the `_FILE` convention).

## 4. Environment variables

Every application variable below is declared and validated in
`apps/api/src/config/env.ts`. Configuration is parsed **once at process start** into a
frozen object, and nothing else reads `process.env`, so this table is the complete list and
this file is the only place to audit for secret handling. An invalid configuration throws
`ConfigurationError` listing every issue rather than failing later on the first request
that needs the value.

The Compose-level variables (image tags, ports, volume names, `BACKUP_RETENTION_DAYS`,
`MONGO_TOOL_MODE`, `VERIFY_DB_SUFFIX`, `MONGO_TOOL_MODE`, `WEB_API_ORIGIN`) are documented
in `infrastructure/docker/.env.example` and are not repeated here.

### Runtime and HTTP

| Variable | Type | Default | Bounds | Notes |
| --- | --- | --- | --- | --- |
| `NODE_ENV` | enum | `development` | `development` \| `test` \| `production` | Controls the production refinements |
| `SERVICE_NAME` | string | `ams-api` | 1–64 | Every log line and the `service` metric label; the worker sets `ams-worker` |
| `INSTANCE_ID` | string | pid | 1–128 | Set distinctly per replica |
| `HOST` | string | `0.0.0.0` | — | |
| `PORT` | integer | `4000` | 1–65535 | |
| `API_BASE_PATH` | string | `/api/v1` | `^/[a-z0-9/_-]*$` | Must be an absolute path |
| `CORS_ORIGINS` | comma list | empty | — | **Wildcard rejected in production** |
| `TRUST_PROXY` | string | `loopback` | — | Numeric values parse as a hop count; `false` disables. **Set to `1` when the nginx profile is active** so the API honours `X-Forwarded-For` from exactly one hop. A wrong value makes `req.ip` — and therefore rate limiting — spoofable |
| `REQUEST_TIMEOUT_MS` | integer | `30000` | 1000–300000 | Returns 503 `SERVICE_DEGRADED` |
| `REQUEST_BODY_LIMIT_BYTES` | integer | `1048576` (1 MiB) | 1024–10485760 | |
| `IMPORT_UPLOAD_LIMIT_BYTES` | integer | `8388608` (8 MiB) | 1024–52428800 | CSV uploads. nginx's `client_max_body_size 10m` is deliberately higher |

### Logging

| Variable | Type | Default | Bounds | Notes |
| --- | --- | --- | --- | --- |
| `LOG_LEVEL` | enum | `info` | `fatal`…`silent` | `debug` enables 4xx and cache-miss detail |
| `LOG_PRETTY` | boolean | `false` | — | Development only (`true` in the Compose stack) |

### MongoDB

| Variable | Type | Default | Bounds | Notes |
| --- | --- | --- | --- | --- |
| `MONGODB_URI` | string | **required** | — | Redacted before it is logged. The Compose default uses `replicaSet=rs0&directConnection=true` |
| `MONGODB_DB_NAME` | string | `bwu_ams` | 1–64 | |
| `MONGODB_MAX_POOL_SIZE` | integer | `20` | 2–200 | **Per process.** N API replicas plus a worker multiply this against the server's connection limit |
| `MONGODB_MIN_POOL_SIZE` | integer | `2` | 0–50 | Must not exceed the maximum |
| `MONGODB_SERVER_SELECTION_TIMEOUT_MS` | integer | `10000` | 500–60000 | |
| `MONGODB_CONNECT_TIMEOUT_MS` | integer | `10000` | 500–60000 | |
| `MONGODB_SOCKET_TIMEOUT_MS` | integer | `45000` | 1000–300000 | |
| `MONGODB_TRANSACTIONS` | boolean | `true` | — | Requires a replica set; `connectMongo` warns if enabled on a standalone server |

### Redis

| Variable | Type | Default | Bounds | Notes |
| --- | --- | --- | --- | --- |
| `REDIS_URL` | string | — | — | Either this, or `REDIS_HOST` + `REDIS_PORT`, is required |
| `REDIS_HOST` | string | — | — | |
| `REDIS_PORT` | integer | `6379` when the host form is used | 1–65535 | |
| `REDIS_USERNAME` | string | `default` when a password is set | — | Use a dedicated Redis user, not an administrator |
| `REDIS_PASSWORD` | string | — | — | Redacted before it is logged |
| `REDIS_TLS` | boolean | `false` | — | Selects `rediss://` in the derived URL |
| `REDIS_REQUIRED` | boolean | `false` | — | **Must be `true` in production**; the refinement rejects `false` |
| `REDIS_KEY_PREFIX` | string | `ams` | 1–64 | Prefixes every namespace: `c`, `sess`, `rl`, `idem` |
| `REDIS_CONNECT_TIMEOUT_MS` | integer | `8000` | 500–30000 | |
| `REDIS_COMMAND_TIMEOUT_MS` | integer | `3000` | 200–30000 | Hard per-command timeout, so a connected-but-silent Redis cannot stall a request |
| `REDIS_MAX_RECONNECT_ATTEMPTS` | integer | `10` | 0–100 | Bounded, so a Redis restart cannot become a reconnect storm |

### Sessions and cookies

| Variable | Type | Default | Bounds | Notes |
| --- | --- | --- | --- | --- |
| `SESSION_SECRET` | string | development placeholder | min 32 | **Production rejects the placeholder.** Changing it invalidates every session and every outstanding CSRF token |
| `SESSION_COOKIE_NAME` | string | `ams_sid` | 1–64 | |
| `CSRF_COOKIE_NAME` | string | `ams_csrf` | 1–64 | Readable by JavaScript by design |
| `COOKIE_DOMAIN` | string | unset | ≤ 253 | |
| `COOKIE_SECURE` | boolean | `true` in production | — | **Must be true in production**; the refinement rejects `false` |

### Password hashing

| Variable | Type | Default | Bounds | Notes |
| --- | --- | --- | --- | --- |
| `ARGON2_MEMORY_KIB` | integer | `19456` | 8192–1048576 | Memory cost dominates resistance to GPU cracking |
| `ARGON2_TIME_COST` | integer | `2` | 1–10 | |
| `ARGON2_PARALLELISM` | integer | `1` | 1–16 | |

Raising these is safe: `needsRehash` reads the stored PHC parameters and upgrades a weaker
digest on the next successful sign-in.

### Rate limiting

| Variable | Type | Default | Bounds | Notes |
| --- | --- | --- | --- | --- |
| `RATE_LIMIT_ENABLED` | boolean | `true` | — | |
| `RATE_LIMIT_ANONYMOUS_PER_MINUTE` | integer | `120` | 10–100000 | Per client IP |
| `RATE_LIMIT_AUTHENTICATED_PER_MINUTE` | integer | `600` | 10–100000 | Per account, falling back to IP |
| `RATE_LIMIT_LOGIN_ATTEMPTS` | integer | `10` | 3–100 | Per 15 minutes, per `IP|identifier` |

### Cache

| Variable | Type | Default | Bounds | Notes |
| --- | --- | --- | --- | --- |
| `CACHE_ENABLED` | boolean | `true` | — | When false, every read goes to MongoDB and `degraded` stays false |
| `CACHE_DASHBOARD_STUDENT_TTL_SECONDS` | integer | `180` | 30–3600 | |
| `CACHE_DASHBOARD_FACULTY_TTL_SECONDS` | integer | `120` | 30–3600 | Shorter, because the faculty dashboard drives action |
| `CACHE_ATTENDANCE_SUMMARY_TTL_SECONDS` | integer | `240` | 30–3600 | |
| `CACHE_ACADEMIC_METADATA_TTL_SECONDS` | integer | `1200` | 60–86400 | Structure, policies and schemes |
| `CACHE_NOTIFICATION_COUNT_TTL_SECONDS` | integer | `60` | 10–600 | |
| `CACHE_TTL_JITTER_RATIO` | number | `0.1` | 0–0.5 | ±10 %, so identical keys do not expire together |

### Jobs

| Variable | Type | Default | Bounds | Notes |
| --- | --- | --- | --- | --- |
| `JOBS_ENABLED` | boolean | `true` | — | |
| `JOBS_INLINE` | boolean | `true` | — | Runs a job loop inside the API process for single-container deployments. **The Compose stack sets `false`** because it runs a dedicated worker; leaving it `true` would have both processes competing for the same jobs |
| `JOBS_POLL_INTERVAL_MS` | integer | `2000` | 250–60000 | Dispatch latency |
| `JOBS_CONCURRENCY` | integer | `4` | 1–32 | |
| `JOBS_LEASE_MS` | integer | `300000` | 10000–3600000 | **Must exceed the slowest expected job**, or a long job is stolen and double-executed |
| `JOBS_MAX_ATTEMPTS` | integer | `5` | 1–20 | |
| `IMPORT_INLINE_ROW_LIMIT` | integer | `500` | 1–100000 | Above this, an import becomes a job |

### Other

| Variable | Type | Default | Bounds | Notes |
| --- | --- | --- | --- | --- |
| `OPENAPI_ENABLED` | boolean | `true` | — | Serves `/api/v1/openapi.json` and `/docs` (routes are design intent) |
| `ALLOW_DESTRUCTIVE_SCRIPTS` | boolean | `false` | — | Seed and reset scripts must be able to refuse to run. `true` in the local Compose stack, `false` in production |

## 5. Reverse proxy, same-origin topology and TLS

Verified from `infrastructure/docker/nginx/nginx.conf` and
`infrastructure/docker/nginx/proxy_params_ams.conf`.

| Location | Behaviour |
| --- | --- |
| `/healthz` | Returns `200 ok` directly from nginx. Deliberately does not touch the applications, so it is a proxy liveness check and not a readiness check |
| `/api/` | Proxied to `ams_api` with **no trailing URI on `proxy_pass`**, so the path is forwarded unchanged and `/api/v1/...` reaches the API as-is |
| `/health` | Proxied to the API |
| `/docs` | Proxied to the API, for the browsable reference |
| `/` | Proxied to `ams_web` |

Proxy settings (`proxy_params_ams.conf`), shared by every location so the forwarded client
metadata cannot drift between the API and the web locations:

| Setting | Value | Why |
| --- | --- | --- |
| `proxy_http_version` | `1.1` | Required for upstream keepalive |
| `Host` | `$host` | — |
| `X-Real-IP` | `$remote_addr` | — |
| `X-Forwarded-For` | `$proxy_add_x_forwarded_for` | The API derives the client IP — and therefore the rate-limit key — from this plus `TRUST_PROXY`. **`TRUST_PROXY` must therefore be `1` when this proxy is in use** |
| `X-Forwarded-Proto` | `$scheme` | Next.js needs it to build absolute URLs |
| `X-Forwarded-Host` / `X-Forwarded-Port` | set | — |
| `Upgrade` / `Connection` | `$http_upgrade` / `$connection_upgrade` | The map resolves to empty for ordinary requests, which makes nginx omit the header and keeps the upstream keepalive pool usable |
| `proxy_connect_timeout` | 5 s | — |
| `proxy_read_timeout` / `proxy_send_timeout` | 60 s | Above `REQUEST_TIMEOUT_MS` (30 s), so the API's own JSON 503 arrives before the proxy gives up |
| `proxy_redirect` | `off` | Redirects and cookies must not be rewritten; the browser must see a single origin |

Edge settings: `client_max_body_size 10m` (deliberately above the 8 MiB upload limit, so the
API's `PAYLOAD_TOO_LARGE` envelope is what the client receives rather than an nginx HTML
error), gzip for JSON and text, `server_tokens off`, upstream keepalive pools of 32.

Security headers are declared **in the server block only**, with a comment explaining why:
nginx does not merge `add_header` between levels, so a location that declares its own
loses the server-level ones. The locations deliberately declare none. The headers set are
`X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`, `Referrer-Policy`,
`Permissions-Policy` (camera, microphone and geolocation denied) and HSTS, plus a CSP for
the Next.js application (`default-src 'self'`, `script-src 'self' 'unsafe-inline'` because
Next.js emits inline bootstrap scripts, `object-src 'none'`, `frame-ancestors 'none'`). The
API sets its own, much stricter `default-src 'none'` policy for JSON responses.

### TLS

The TLS server block in `nginx.conf` is **commented out and must be enabled for
production**. Enabling it requires: mounting the certificate and key at
`/etc/nginx/certs/`, uncommenting both the `443` server block and the `80`→`443` redirect,
setting the real `server_name`, and setting `TRUST_PROXY=1` for the API because nginx then
becomes one proxy hop. The commented block already specifies TLS 1.2/1.3 only,
`HIGH:!aNULL:!MD5` ciphers, HSTS with `includeSubDomains; preload`, and
`upgrade-insecure-requests` in the CSP — the last of these is deliberately absent from the
plain-HTTP block so the local stack keeps working.

Requirements not expressed in the configuration and therefore on the operator:

- A certificate from a real authority with automatic renewal, and **renewal monitored** — an
  expired certificate on an academic portal is a total outage during a submission or results
  window.
- No SSLv3 or TLS 1.0/1.1 anywhere in the chain.
- The certificate and key are mounted as secrets, not baked into an image.

## 6. Zero-downtime rollout

```mermaid
sequenceDiagram
    autonumber
    participant Op as Operator
    participant N as nginx
    participant A1 as API replica (old)
    participant A2 as API replica (new)
    participant R as Redis (shared)
    participant M as MongoDB

    Op->>M: run index creation / migration (backwards compatible only)
    Op->>A2: start the new replica
    A2->>M: connect; verify transaction support
    A2->>R: connect
    A2-->>Op: /health/ready reports ready
    Op->>N: add A2 to the upstream pool
    Op->>A1: SIGTERM
    A1->>N: stops accepting new connections
    Note over A1: in-flight requests drain, bounded by REQUEST_TIMEOUT_MS
    A1->>M: close the Mongoose connection
    A1->>R: close the Redis client
    A1-->>Op: exit 0
    Op->>N: remove A1 from the pool
```

Rules:

1. **Migrations must be backwards compatible for one release.** Add a field with a default
   before requiring it; write the new shape before reading only the new shape; never rename
   a field in one step.
2. **Index creation is a deployment step.** `autoIndex` is off in production, so run
   `pnpm db:indexes` **before** deploying the code that needs the indexes. A foreground index
   build on `attendance_records` blocks writes for its duration.
3. **Start new replicas before stopping old ones,** and tell nginx about them first, or there
   is a gap. With the single-`server` upstream in the shipped `nginx.conf`, a rolling
   replacement needs either a scaled Compose service plus a reload or a second upstream
   entry; adding replicas is a Compose/nginx change, not a runtime one.
4. **Drain on `SIGTERM`,** with a `stop_grace_period` above `REQUEST_TIMEOUT_MS`. The handler
   is specified in [observability.md](../architecture/observability.md) §6. **The container
   entrypoint `exec`s the command**, so the server receives the signal directly rather than
   through a shell — which is what makes the drain possible at all.
5. **The worker is replaced last.** Jobs are leased in MongoDB, so a worker terminated
   mid-job leaves an expired lease and the job is picked up again.
6. **Never run `seed:reset` against production.** `ALLOW_DESTRUCTIVE_SCRIPTS` must be false.
7. **Do not change `SESSION_SECRET` during a rollout.** It invalidates every session and every
   outstanding CSRF token. Rotate it deliberately, in a maintenance window.
8. **Deploys do not flush the cache.** If a release changes a response shape, bump the
   affected cache group version or run an administrative purge, or well-formed stale JSON
   from the previous shape will be served.

## 7. Rollback

| Situation | Action | Notes |
| --- | --- | --- |
| Bad application release, no schema change | Redeploy the previous image tag | Sessions survive; purge the cache if a response shape changed |
| Bad release with a cache key or shape change | Redeploy the previous tag, then bump the group version or purge | Stale JSON deserialises into the old shape and will be served |
| Bad index | `db.collection.dropIndex(...)`, then redeploy | Indexes are additive; dropping one degrades performance, not correctness |
| Bad data migration | **Not a code rollback.** Restore is the only safe path | See [backup-recovery.md](backup-recovery.md) |
| Bad settings, permission or policy change | Revert through the settings API | Audited and reversible without a deploy |
| Bad nginx configuration | `nginx -t` before reloading, then reload | The config file's header documents a `docker run … nginx -t` validation command |

## 8. Scaling the API horizontally

1. **Add replicas behind nginx.** No sticky sessions: sessions, cache, rate limits and
   idempotency are all in Redis. `docker compose up --scale api=N` is the mechanism, but the
   shipped `nginx.conf` has a single `server api:4000` upstream, so the upstream must be
   updated (or Docker's DNS round-robin relied upon) for the replicas to receive traffic.
2. **Size the MongoDB connection pool deliberately.** `MONGODB_MAX_POOL_SIZE` is per
   process. Three API replicas at the default 20 plus a worker is 80 connections. Lower the
   per-replica pool or raise the server limit with the memory to back it.
3. **Set a distinct `INSTANCE_ID` per replica** so a per-replica problem is visible in the
   logs and in the `instance` label.
4. **Keep `JOBS_INLINE=false`** whenever a worker service is running, or every API replica
   will also run a job loop.
5. **Expect Redis to be the shared bottleneck before the API is.** Every authenticated
   request reads a session; every cached read reads version counters. Watch redis command
   latency and `evicted_keys`.
6. **Expect MongoDB next.** Watch the slow-query log and index usage. The first index whose
   absence hurts is `attendance_records { studentUserId: 1, courseOfferingId: 1 }`.
7. **Read replicas are not a quick win.** `readPreference` is `primary` by design, because
   attendance and marks are written and immediately read back.
8. **The performance budgets are targets.** p95 read under 300 ms, p95 write under 500 ms,
   cached dashboard under 80 ms, against roughly 5 000 students, 200 offerings and 150 000
   attendance records. They have **not been measured**. See
   [KNOWN-LIMITATIONS.md](../KNOWN-LIMITATIONS.md).

## 9. Go-live checklist

**Configuration**

- [ ] `NODE_ENV=production`
- [ ] `SESSION_SECRET` freshly generated, at least 32 characters, stored as a secret, and
      **not** the development placeholder
- [ ] `COOKIE_SECURE=true`, `COOKIE_DOMAIN` set to the real domain
- [ ] `CORS_ORIGINS` contains only the real origin; no wildcard
- [ ] `REDIS_REQUIRED=true`
- [ ] `ALLOW_DESTRUCTIVE_SCRIPTS=false`
- [ ] `LOG_PRETTY=false`, `LOG_LEVEL=info`
- [ ] `INSTANCE_ID` distinct per replica
- [ ] `TRUST_PROXY=1` with the nginx profile active
- [ ] `JOBS_INLINE=false` with a dedicated worker
- [ ] `JOBS_LEASE_MS` above the slowest expected job
- [ ] `MONGODB_MAX_POOL_SIZE` sized against the server limit times the replica count

**Infrastructure**

- [ ] **`docker-compose.prod.yml` written** — it does not exist yet
- [ ] **`infrastructure/README.md` written** — referenced by every maintenance script
- [ ] Data-tier `ports` removed for `mongo` and `redis`, and both on an internal-only network
- [ ] TLS server block enabled in `nginx.conf`, certificate mounted and auto-renewal verified
- [ ] `nginx -t` passes with the production configuration
- [ ] `client_max_body_size` above the upload limit; `proxy_read_timeout` above
      `REQUEST_TIMEOUT_MS`
- [ ] MongoDB authentication with a database-scoped application user, not root
- [ ] Redis password or ACL user set, on a private network
- [ ] The Redis eviction policy understood: local `noeviction`, managed `volatile-lru` and
      immutable. A dedicated `noeviction` instance is required if BullMQ is adopted
- [ ] `stop_grace_period` on `api` and `worker` above the request timeout
- [ ] Container CPU and memory limits set, with headroom
- [ ] `MONGO_WIREDTIGER_CACHE_GB` raised from the development 0.5 GiB

**Data**

- [ ] `pnpm db:indexes` run and every index in
      [indexing-strategy.md](../architecture/indexing-strategy.md) present
- [ ] The unique indexes in particular present — they are the final integrity protection
- [ ] Institutional settings seeded (institution profile, timezone, locale)
- [ ] An institution-scope attendance policy and assessment scheme exist, or the documented
      defaults are explicitly accepted
- [ ] An initial administrator account exists, created through a deliberate audited
      procedure rather than a hard-coded credential
- [ ] **No real student data has been loaded through a seed or fixture**
- [ ] `pnpm db:backup` scheduled and the first backup has succeeded
- [ ] `verify-backup.sh` has been run and passed

**Verification**

- [ ] `pnpm typecheck`, `pnpm lint`, `pnpm test`, `pnpm build` all pass in CI
- [ ] `GET /healthz` through nginx returns 200
- [ ] `GET /health` and `GET /health/ready` return 200, and `/health/ready` returns 503 when
      MongoDB is stopped (test it)
- [ ] `GET /metrics` reachable from the monitoring network and not from the internet
- [ ] Sign-in works over HTTPS; cookies are `HttpOnly`, `Secure`, `SameSite=Lax`
- [ ] Sign-out revokes the session; a password reset signs every device out
- [ ] A 401 clears the cookies rather than leaving the browser presenting a dead session
- [ ] **Redis stopped:** an authenticated route returns 503 and does **not** fall back to
      anonymous access; a public cached read still succeeds and reports `degraded`
- [ ] **MongoDB stopped:** every data route returns 503 and `/health/ready` reports not-ready
- [ ] A rate-limit breach returns 429 with `Retry-After`
- [ ] An oversized body returns 413 with the JSON error envelope, not an nginx HTML page
- [ ] An unauthorised scope access returns 403 `SCOPE_DENIED` without confirming the record
      exists
- [ ] An unpublished assessment is invisible to a student, including through a warm cache
- [ ] An archive operation preserves the record and removes it from default lists
- [ ] The audit log records a sign-in, a roster submission, a publication and an archive
- [ ] Alerting configured for the metrics in
      [observability.md](../architecture/observability.md) §5

**Operational readiness**

- [ ] [runbook.md](runbook.md) read by whoever is on call
- [ ] Backup schedule and retention configured, and the first backup succeeded
- [ ] A restore rehearsed through `restore-mongo.sh` and verified with `verify-backup.sh`
- [ ] Someone owns certificate renewal, dependency updates and the dependency audit
- [ ] The known limitations have been read and accepted by the institution
