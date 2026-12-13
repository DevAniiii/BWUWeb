# Operational Runbook

Seven incidents, each with symptoms, immediate diagnosis, mitigation and follow-up. The
diagnosis commands are written for the Compose deployment in
[deployment.md](deployment.md); adapt the paths if the topology differs.

Two facts determine most of the behaviour described here:

1. **Authentication fails closed.** When Redis is unreachable, authenticated requests return
   503 `DEPENDENCY_UNAVAILABLE`. There is no degraded anonymous mode and no "trust the
   cookie" fallback (`apps/api/src/infra/session/session-store.ts`, verified).
2. **Cached reads degrade to MongoDB.** When Redis is unreachable, reads that do not need a
   session still succeed and are marked `degraded: true` in `meta`
   (`apps/api/src/infra/cache/cache.ts`, verified).

So a Redis outage is a **total authentication outage** and a **partial read outage**, not a
total outage. A MongoDB outage is a total data outage. The distinction decides which of the
following apply.

## Conventions used below

```bash
COMPOSE='docker compose -f infrastructure/docker/docker-compose.yml'
# add --profile proxy when the nginx service is part of the stack
COMPOSE='docker compose -f infrastructure/docker/docker-compose.yml --profile proxy'
```

| What | Where |
| --- | --- |
| API logs | `docker compose logs -f api` (JSON when `LOG_PRETTY=false`) |
| Worker logs | `docker compose logs -f worker` |
| Readiness | `curl -fsS http://localhost:4000/health/ready` |
| Liveness | `curl -fsS http://localhost:4000/health` |
| Proxy liveness | `curl -fsS http://localhost:8080/healthz` |
| Metrics | `curl -fsS http://localhost:4000/metrics` |
| Redis CLI | `docker compose exec redis redis-cli --no-auth-warning -a "$REDIS_PASSWORD"` |
| Mongo shell | `docker compose exec mongo mongosh --quiet "$MONGODB_ADMIN_URI"` |

**Always capture the correlation id.** Every error response carries `requestId`, and it
appears in the log line, the error body and the audit entry. `grep <requestId>` in the API
logs is the single fastest diagnostic step available and it should be the first thing done
for any user-reported problem.

---

## 1. Redis is down

### Symptoms

- Authenticated requests return **503 `DEPENDENCY_UNAVAILABLE`** with the message "The
  session service is temporarily unavailable".
- The sign-in endpoint also returns 503 **before any password is verified**.
- Public and unauthenticated reads still work and carry `degraded: true` in `meta`.
- `ams_redis_up == 0`.
- Logs at warn: `redis client error`, `cache unavailable; reading origin`,
  `rate limiting degraded to per-instance counters: Redis unavailable`.
- If it lasts, `ams_rate_limit_degraded_total` is greater than zero and responses carry
  `X-RateLimit-Degraded: per-instance`.

### Immediate diagnosis

```bash
docker compose ps redis
docker compose exec redis redis-cli --no-auth-warning -a "$REDIS_PASSWORD" ping      # expect PONG
docker compose exec redis redis-cli --no-auth-warning -a "$REDIS_PASSWORD" info server | grep -E 'uptime|redis_version'
docker compose exec redis redis-cli --no-auth-warning -a "$REDIS_PASSWORD" info memory | grep -E 'used_memory_human|maxmemory_human|maxmemory_policy'
docker compose exec redis redis-cli --no-auth-warning -a "$REDIS_PASSWORD" info stats  | grep -E 'evicted_keys|rejected_connections|expired_keys'
docker compose exec redis redis-cli --no-auth-warning -a "$REDIS_PASSWORD" info clients | grep -E 'connected_clients|blocked_clients'
docker compose logs --tail=200 redis
docker compose logs --tail=200 api | grep -i redis
```

Also check the API side, because the API's own reconnect budget is bounded:

```bash
docker compose logs api | grep -c 'redis reconnect attempts exhausted'
```

`REDIS_MAX_RECONNECT_ATTEMPTS` defaults to 10. If the budget is exhausted, the client has
**stopped trying** and will not recover on its own when Redis returns.

### Mitigation

1. **If Redis is running but unreachable from the API**, it is a network or DNS problem
   between containers. `docker compose exec api getent hosts redis` confirms resolution.
2. **If Redis is OOM-killed**, check `used_memory_human` against `maxmemory_human`. The
   Compose stack sets `maxmemory 1gb` with `noeviction`, so a full instance **rejects
   writes** rather than evicting. The fix is to raise `maxmemory` or remove the line, not to
   change the policy — `noeviction` is deliberate locally.
3. **If the reconnect budget is exhausted**, the API must be restarted to re-establish the
   connection: `docker compose restart api`. Do this one replica at a time.
4. **To restore service fast**, restart Redis if the process is unhealthy:
   `docker compose restart redis`. **Sessions are lost**, so every user is signed out. That
   is an acceptable outcome — the alternative is a longer authentication outage.
5. **Do not** restart the API before Redis is healthy, or the new process will also exhaust
   its reconnect budget.
6. If this is the managed production Redis and eviction is implicated
   (`evicted_keys` increasing), see §6 and [adr/0006](../adr/0006-redis-responsibilities.md):
   **sessions are evictable under `volatile-lru`**, which is the documented reason for the
   deployment's main Redis caveat.

### Follow-up

- If sessions were lost, expect a sign-in spike and a support load; tell the institution.
- Confirm `evicted_keys` trend. A rising trend with `noeviction` set is impossible, which
  means the instance is not the one you think it is — check the URL and the password.
- If the cause was memory, size the instance against peak concurrent sessions **plus** cache
  working set, and consider the split described in ADR 0006.
- If the cause was the reconnect budget, reconsider `REDIS_MAX_RECONNECT_ATTEMPTS`. It is
  bounded deliberately, to prevent a reconnect storm, so raising it trades one failure mode
  for another.

---

## 2. MongoDB is down

### Symptoms

- **Every** data route returns 503. Nothing is cached enough to hide this.
- `ams_mongo_up == 0`, **and `ams_ready == 0`** — because `setMongoUp` writes both.
- `docker compose ps` shows `mongo` unhealthy or exited.
- Logs: `mongodb disconnected`, `mongodb connection error`.
- Because Mongo is the system of record, **no derived figure can be computed**, so even a
  cached-read fallback has nothing to fall back to.

### Immediate diagnosis

```bash
docker compose ps mongo
docker compose logs --tail=200 mongo
docker compose exec mongo mongosh --quiet --eval 'db.hello()'
docker compose exec mongo mongosh --quiet --eval 'db.serverStatus().connections'
docker compose exec mongo mongosh --quiet --eval 'rs.status().members.map(m => ({name:m.name, stateStr:m.stateStr, health:m.health}))'
df -h /var/lib/docker            # the most common cause: the volume is full
docker inspect --format '{{.State.Health.Status}}' "$(docker compose ps -q mongo)"
```

Note the health check is deliberately credential-free and tests
`db.hello().isWritablePrimary`. A member that answers `hello` but reports
`isWritablePrimary: false` is **not** writable and every write will fail with a not-primary
error — a distinct failure from "down".

### Mitigation

1. **If the volume is full**, see §7. A full MongoDB data volume is the single most common
   cause of an unexpected MongoDB outage.
2. **If mongod is OOM-killed**, check the container memory limit against
   `MONGO_WIREDTIGER_CACHE_GB` (0.5 GiB in the local stack). WiredTiger's cache is only part
   of mongod's resident memory; the container needs headroom above it.
3. **If the replica set lost its PRIMARY**, the local single-node set cannot fail over.
   Re-initiate only if you understand the data implications:
   `rs.status()` first, and never `rs.initiate()` on a member that already holds data.
4. **If mongod will not start**, read the log rather than guessing. A WiredTiger recovery
   failure may need `--repair`, which can lose data — **take a copy of the data volume
   first**.
5. **Do not restart the API or the worker expecting recovery.** They are not the problem, and
   `bufferCommands: false` means they fail fast and honestly rather than queueing.
6. **If data loss is suspected, stop.** Follow
   [backup-recovery.md](backup-recovery.md) §5 rather than attempting an in-place repair.

### Follow-up

- If unavailability was storage-related, review the free-space alerting (§7) and the
  WiredTiger cache sizing.
- If the deployment is still a single-node replica set, this incident is the argument for a
  three-member set: **there is no failover today**, so every MongoDB outage is a full outage
  for its whole duration. Record that in the incident review.
- Verify `pnpm db:indexes` after any restart that involved a repair.

---

## 3. Elevated 5xx

### Symptoms

- `sum(rate(ams_http_requests_total{status=~"5.."}[5m])) / sum(rate(ams_http_requests_total[5m])) > 0.02`.
- Users report generic "Something went wrong. Quote the reference when contacting support."
  errors — that is the `INTERNAL_ERROR` body, which deliberately exposes nothing.
- Logs at `error` with `unhandled error`.

### Immediate diagnosis

`INTERNAL_ERROR` means the failure was **not** an `AppError`, so it is a bug or an
unrecognised dependency failure. The log line has the stack.

```bash
# Which routes and statuses are failing?
curl -fsS http://localhost:4000/metrics \
  | grep '^ams_http_requests_total' \
  | grep -E 'status="5[0-9][0-9]"' \
  | sort -t'}' -k2 -rn | head -20

# Which failures are unexpected bugs rather than handled errors?
docker compose logs --tail=500 api | grep -c '"msg":"unhandled error"'
docker compose logs --tail=500 api | grep '"msg":"unhandled error"' | tail -20

# Is it one dependency or the whole process?
curl -fsS http://localhost:4000/health/ready
curl -fsS http://localhost:4000/metrics | grep -E '^ams_(mongo|redis|ready)'
```

Distinguish the causes by the error code in the logs, because the responses are uniform:

| Log evidence | Likely cause | Go to |
| --- | --- | --- |
| `503` with `DEPENDENCY_UNAVAILABLE` | Redis or MongoDB | §1 or §2 |
| `503` with `SERVICE_DEGRADED` | Request timeout | below |
| `500` with `unhandled error` and a stack | A bug | below |
| `500` with `INTERNAL_ERROR` and `StrictModeError` | A service wrote a field the schema does not declare — a code defect | below |

**Request timeouts.** `SERVICE_DEGRADED` after `REQUEST_TIMEOUT_MS` (30 s) means a handler
did not finish. `Server-Timing` on the response gives the total duration, and the
`ams_http_request_duration_seconds` histogram with the `route` label identifies which
endpoint. The usual cause is an unbounded query — most often a missing index — or an
unusually large export being attempted inline.

**Bugs.** A stack trace is in the log and nowhere else. Read it, correlate with
`requestId`, and check whether the failure is confined to one route
(`ams_http_requests_total{route=...}`) or platform-wide.

### Mitigation

1. **Single route failing:** if it is non-essential, disable or hide it in the UI rather
   than rolling back the release. A marks grid failure and an audit-list failure have very
   different urgencies.
2. **Platform-wide 500s:** roll back to the previous image tag. See
   [deployment.md](deployment.md) §7. Sessions survive a rollback because they are in Redis.
3. **Latency-driven 503s:** identify the slow route from the histogram. If it is an export,
   the fix is `INLINE_EXPORT_ROW_LIMIT` (5 000) and moving the work to a job. If it is an
   administrator list, check the `sortBy` allow-list and the supporting index.
4. **Rate-limit-related 429s misread as 5xx:** they are not; `RATE_LIMITED` is 429 and is
   logged at warn. If 429 rate is the real complaint, go to §4.
5. **Never widen the error response to debug in production.** The stack is in the log; put it
   there, not in the response.

### Follow-up

- Every `INTERNAL_ERROR` is a defect. File it with the `requestId`, the stack and the route.
- If the cause was a missing index, add it. If it was an unbounded query, add the bound.
- Consider whether the timeout was too short or the operation belonged in a job. A request
  that legitimately takes 25 seconds belongs in a job.

---

## 4. Login failures spiked

### Symptoms

- `rate(ams_http_requests_total{status="401"}[5m])` above baseline, or 429s on the sign-in
  route.
- Logs at warn: `INVALID_CREDENTIALS` and `RATE_LIMITED`.
- Support reports of "my password stopped working".
- Audit log filling with `auth.login_failed`.
- Possibly `ACCOUNT_LOCKED` (423) once `maxFailedLoginAttempts` (default 8) is reached.

### Immediate diagnosis

```bash
# How much, and from where?
docker compose logs --since 30m api | grep -c '"code":"INVALID_CREDENTIALS"'
docker compose logs --since 30m api | grep -c '"code":"RATE_LIMITED"'
docker compose logs --since 30m api | grep '"code":"INVALID_CREDENTIALS"' \
  | grep -oE '"ip":"[^"]+"' | sort | uniq -c | sort -rn | head -20

# Aimed at one account or spread across many?
docker compose logs --since 30m api \
  | grep -oE '"msg":"[^"]*"' | sort | uniq -c | sort -rn | head

# Lockouts, and why
docker compose exec mongo mongosh --quiet "$MONGODB_ADMIN_URI" --eval '
  db.getSiblingDB("bwu_ams").users.find(
    { $or: [ { lockedUntil: { $gt: new Date() } },
             { failedLoginAttempts: { $gte: 3 } } ] },
    { email: 1, status: 1, failedLoginAttempts: 1, lockedUntil: 1 }
  ).sort({ failedLoginAttempts: -1 }).limit(20).toArray()'
```

| Pattern | Reading |
| --- | --- |
| Many IPs, few accounts per IP, spread across accounts | **Credential stuffing.** Attackers replay leaked credentials |
| One IP or a narrow range, many accounts | **Password spraying.** A few common passwords against many accounts |
| One account, distributed IPs | **Targeted attack** on a specific person, or a broken client retrying |
| One account, one IP, a steady trickle | Almost certainly a **user error** or a stale saved password, not an attack |
| A sudden spike across all users at one moment | A **deployment or configuration change** — check whether `SESSION_SECRET` changed, which would invalidate sessions and surface as a mass re-authentication |

**First rule out the self-inflicted cause.** If `SESSION_SECRET` was rotated or changed, every
session is invalid and `SESSION_EXPIRED`/`SESSION_INVALID` codes will dominate, not
`INVALID_CREDENTIALS`. Check the codes before assuming an attack.

**Check Redis first.** If Redis is down, sign-in returns 503 and no password is verified, so
users report "login is broken" without any 401s. That is §1, not this.

### Mitigation

1. **Credential stuffing or spraying from identifiable sources:** block at the edge. nginx
   can deny a CIDR or rate-limit the sign-in location more tightly than the application
   default. This is faster and cheaper than anything in the application.
2. **Tighten the login limiter temporarily** by lowering `RATE_LIMIT_LOGIN_ATTEMPTS`
   (default 10 per 15 minutes per `IP|identifier`). Note the trade: a legitimate user who
   mistypes repeatedly may be locked out. Prefer an edge block where the source is
   identifiable.
3. **Do not disable `RATE_LIMIT_ENABLED`.** It is the only control that bounds a
   password-guessing attack.
4. **Do not unlock accounts in bulk** unless the lockouts are self-inflicted (a bad deploy).
   If they are, unlocking defeats a control that is working. If they are not, unlocking helps
   the attacker.
5. **If accounts are locked and the cause was legitimate** (a lab of students signing in
   with a shared wrong password), unlock the specific accounts and tell them. The lockout
   clears automatically after `lockoutMinutes` (default 15).
6. **Notify the affected users if credentials may be compromised.** If the pattern is
   spraying and any sign-in succeeded, the affected accounts should change passwords, which
   also invalidates their sessions through `tokenVersion`.
7. **Check whether MFA exists.** It does not, in this release. That is the structural
   mitigation and it is recorded in [KNOWN-LIMITATIONS.md](../KNOWN-LIMITATIONS.md).

### Follow-up

- Add alerting on the 401 rate with a baseline, so the next attempt is noticed in minutes
  rather than by a support call.
- Consider whether the sign-in identifier policy makes spraying easier: sign-in accepts either
  email **or** institutional id. If enrolment numbers are sequential and public, an attacker
  knows every username. That is a deliberate usability decision with a security cost, and it
  is worth revisiting.
- Review the audit log for `auth.login_succeeded` from unexpected sources for the same window.

---

## 5. Background jobs are failing

### Symptoms

- `increase(ams_jobs_processed_total{status="failed"}[15m]) > 3`.
- `ams_job_queue_depth{state="queued"}` growing while `{state="running"}` stays at zero.
- An import accepted by the UI never completes; an export never appears.
- Jobs show `failed` with `lastError` in the admin view.
- If the worker is dead: `rate(ams_jobs_processed_total[15m]) == 0` **with a non-zero queued
  depth** — the critical case, because nothing is draining.

### Immediate diagnosis

```bash
docker compose ps worker
docker compose logs --tail=200 worker
docker compose logs --tail=300 worker | grep -E '"level":"error"|lastError|failed'

# Queue state, per type and status
docker compose exec mongo mongosh --quiet "$MONGODB_ADMIN_URI" --eval '
  const jobs = db.getSiblingDB("bwu_ams").jobs;
  printjson(jobs.aggregate([
    { $group: { _id: { type: "$type", status: "$status" }, n: { $sum: 1 } } },
    { $sort: { n: -1 } }
  ]).toArray());'
```

```bash
# The oldest stuck queued job: is its runAt in the future (backoff) or past (stuck)?
docker compose exec mongo mongosh --quiet "$MONGODB_ADMIN_URI" --eval '
  const jobs = db.getSiblingDB("bwu_ams").jobs;
  printjson(jobs.find({ status: "queued" })
    .sort({ runAt: 1 }).limit(5)
    .projection({ type:1, runAt:1, attempts:1, maxAttempts:1, lastError:1 }).toArray());'

# Jobs holding a lease: is the worker that holds it alive?
docker compose exec mongo mongosh --quiet "$MONGODB_ADMIN_URI" --eval '
  const jobs = db.getSiblingDB("bwu_ams").jobs;
  printjson(jobs.find({ status: "running" })
    .projection({ type:1, lockedBy:1, leaseExpiresAt:1, startedAt:1 }).toArray());'
```

| Reading | Cause | Action |
| --- | --- | --- |
| Queued jobs, worker not running | Worker crashed or was never started | Start it. The jobs are in MongoDB and have not been lost — this is the whole point of ADR 0007 |
| Queued jobs, worker running, `runAt` in the future | Normal exponential backoff | Wait; check the error trend |
| Queued jobs, `runAt` in the past, nothing running | The claim is failing. Check the `{status, runAt}` index exists, and that the worker can reach MongoDB | `pnpm db:indexes`; check worker logs |
| `running` with `leaseExpiresAt` in the past | **A worker died holding a lease.** The lease will expire and the job will be retried | Confirm, then wait for `JOBS_LEASE_MS`, or clear the lease explicitly if a job is blocking |
| `running` with a future lease and no worker | A worker crashed recently | Wait for the lease to expire |
| `failed` with `attempts == maxAttempts` | Exhausted | Retry through the jobs admin API with `resetAttempts` |
| `lastError` about a CSV row | Bad input, not a system fault | The import preview should have caught it; investigate the validator |

**A job that keeps failing on the same input will exhaust its attempts and stop.** That is
correct: an unbounded retry would spin forever. `JOBS_MAX_ATTEMPTS` defaults to 5.

### Mitigation

1. **Restart the worker** if it is not running: `docker compose restart worker`. Jobs are
   leased in MongoDB, so a restart loses at most the in-progress attempt.
2. **Retry failed jobs** through the jobs admin API:
   `POST /api/v1/jobs/{id}/retry` with `{ reason, resetAttempts: true }`. This is audited as
   `job.retried`.
3. **Cancel a job that should not run** with `POST /api/v1/jobs/{id}/cancel`.
4. **Never delete a job document to clear a queue.** It destroys the record of what was
   attempted, and if the job was an import the operator loses the only evidence of what was
   staged.
5. **If the queue depth is growing faster than the worker drains it**, raise
   `JOBS_CONCURRENCY` (default 4) or scale the worker. **Check MongoDB's capacity first**: the
   claim and progress updates are document writes on the same database that serves requests.
6. **If a lease is stuck and blocking**, note that the lease is a safety mechanism, not a bug.
   Clearing `lockedBy` and `leaseExpiresAt` by hand makes the job claimable again, but only do
   it once you are certain the worker is dead — otherwise two workers will run the same job,
   which requires the handler to be idempotent.
7. **`JOBS_INLINE=false` must hold wherever a worker service runs**, or API replicas also claim
   jobs. It is safe (the lease prevents double execution) but wasteful and confusing.

### Follow-up

- If the failure was a handler bug, fix it and retry with `resetAttempts`.
- If the failure was bad input, improve the preview validation so it is caught before commit.
- If jobs are routinely slow, revisit `JOBS_LEASE_MS`: it must exceed the slowest expected
  job, or long jobs are stolen and double-executed.
- If queue depth is structurally growing, that is the extraction signal in ADR 0001.

---

## 6. Cache hit ratio collapsed

### Symptoms

- `ams_cache_hits_total / (hits + misses)` drops below 0.5 over 10 minutes, with traffic above
  a floor.
- MongoDB load and read latency rise together, because misses are now reads.
- `ams_cache_degraded_reads_total` increasing means Redis is unavailable — that is §1, not
  this section.
- `ams_cache_errors_total` increasing.
- `revalidationsFailed` moving means values are being discarded by the publication guard,
  which is the guard **working**, not a fault.

### Immediate diagnosis

```bash
curl -fsS http://localhost:4000/metrics | grep -E '^ams_cache_'
docker compose exec redis redis-cli --no-auth-warning -a "$REDIS_PASSWORD" info stats \
  | grep -E 'keyspace_hits|keyspace_misses|evicted_keys|expired_keys'
docker compose exec redis redis-cli --no-auth-warning -a "$REDIS_PASSWORD" dbsize
docker compose exec redis redis-cli --no-auth-warning -a "$REDIS_PASSWORD" info memory \
  | grep -E 'used_memory_human|maxmemory_human|maxmemory_policy'
# Version counters: a group being INCR-ed constantly is a mutation loop.
docker compose exec redis redis-cli --no-auth-warning -a "$REDIS_PASSWORD" \
  --scan --pattern '{ams:c:*}:gen' | head -20
```

| Reading | Cause |
| --- | --- |
| `evicted_keys` increasing | Memory pressure. Under `volatile-lru`, TTL'd keys — including cache entries and **sessions** — are evicted. See also §1 |
| `dbsize` near zero while traffic is normal | Redis was restarted, or a purge ran. The cache is cold but will warm |
| A group's `gen` counter far higher than others | A mutation is bumping a version on every request. This is a **code defect** and destroys the hit ratio by design |
| Misses high only on one route | A cache key that includes something unstable — a page number, a timestamp or a request id in the domain |
| Errors, not misses | A serialisation failure or a key-layout change after a deploy |

**The most important distinction:** a collapsed hit ratio caused by **evictions** is a
capacity problem; one caused by **version bumps** is a code problem. The Redis statistics tell
you which.

### Mitigation

1. **If it is eviction:** raise `maxmemory` (the Compose stack sets 1 GiB) or move the cache
   to a separate instance, as ADR 0006 describes. **Note that `volatile-lru` makes sessions
   evictable**, so this is also an authentication-availability risk, not merely a performance
   one.
2. **If it is a version bump loop:** find the mutation. Check the API log for repeated
   invalidations and the `{ams:c:*}:gen` counters above. A service that invalidates a group on
   a read, or on every page of a paginated list, is the usual cause. This must be fixed in
   code; no operational action helps.
3. **If it is a cold cache after a restart:** do nothing. It warms within one TTL cycle. If the
   cold start itself is the problem, warm the busiest dashboards deliberately.
4. **If a response shape changed in a deploy:** old, well-formed JSON is being deserialised
   into the new shape or failing. Bump the affected group version, or run
   `purgeAll(maxKeys)` for a breaking change. See
   [caching-strategy.md](../architecture/caching-strategy.md) §11.
5. **Last resort, correctness emergency:** the administrative `purgeAll` removes up to 10 000
   keys. It destroys the hit ratio and **does not fix a missing invalidation**. Use it only
   when stale data is being served and the cause is unknown.

### Follow-up

- If evictions caused it, this is the concrete signal that justifies splitting Redis, which
  ADR 0006 lists as the trigger.
- If a code defect caused it, add an integration test that asserts the mutation invalidates
  exactly the intended domains and nothing more.
- Record the hit ratio and TTLs as a baseline, so the next drop is measurable rather than
  anecdotal.

---

## 7. Disk full

### Symptoms

- MongoDB: writes fail, or mongod refuses to start with a WiredTiger error. Eventually every
  data route fails — this becomes §2.
- Redis: if `appendonly yes`, AOF writes fail; `info persistence` shows a write error. Under
  `noeviction`, writes are **rejected** rather than keys evicted.
- Docker: containers exit or fail to restart; image pulls fail.
- Logs stop growing or the logging driver starts dropping lines.
- **A full disk is the most common single cause of an unexpected MongoDB outage.**

### Immediate diagnosis

```bash
df -h
df -i                                  # inode exhaustion looks like a full disk
du -sh /var/lib/docker/volumes/* 2>/dev/null | sort -h | tail -20
du -sh infrastructure/backups/* 2>/dev/null | sort -h | tail
docker system df -v | head -40
docker compose logs --tail=100 mongo | tail -30
docker compose exec redis redis-cli --no-auth-warning -a "$REDIS_PASSWORD" info persistence \
  | grep -E 'aof_last_write_status|rdb_last_bgsave_status'
```

| Culprit | How to confirm |
| --- | --- |
| MongoDB data volume | Largest volume under `/var/lib/docker/volumes`; grows continuously by design because academic records are never deleted |
| Backup archives | `infrastructure/backups/`; the default retention is 14 days (`BACKUP_RETENTION_DAYS`) and there is **no off-host copy**, so every archive is local |
| Container logs | `docker system df` and the logging driver's configuration |
| Docker images and build cache | `docker system df -v` |
| WiredTiger temporary files | Should be reclaimed automatically; if not, a clean shutdown and restart is needed |

### Mitigation

1. **Free space in the least harmful place first.** In order of preference:
   1. Docker build cache and dangling images: `docker builder prune` and
      `docker image prune`. Safe.
   2. Old backup archives beyond the retention window: delete the oldest, but **only after
      confirming at least one recent archive is valid** with
      `verify-backup.sh`. Deleting the only good backup to free space is the worst trade
      available.
   3. Old container logs, if the logging driver is not bounded. Configure rotation rather than
      deleting.
   4. `docker system prune` — careful: it removes stopped containers and unused networks, and
      can remove a stopped datastore container. Never use `--volumes`.
2. **Never delete MongoDB data files to free space.** They are the system of record. A
   deleted collection file is unrecoverable except from a backup, and the audit log that
   would explain the incident is in the same database.
3. **Never run `docker system prune --volumes`.** It removes named volumes, including
   `mongo-data`.
4. **If mongod is already refusing writes**, free space and then restart it. It should
   recover; verify with `rs.status()` and a read before returning the API to service.
5. **If Redis is failing AOF writes**, it is still serving reads and rejecting writes. Free
   space and check `aof_last_write_status`.
6. **Grow the volume.** This is the real fix; everything above is triage. Academic collections
   grow monotonically, so capacity planning must account for **permanent** growth, not just a
   working set.
7. **Reduce MongoDB's footprint only by policy, never by deletion.** `retention.jobRetentionDays`
   (30), `notificationRetentionDays` (180) and `auditLogRetentionDays` (1825, `0` disables)
   are the only sanctioned reductions, and they act on operational collections, not on
   attendance or marks.

### Follow-up

- **Configure free-space alerting.** Warn at 70 % and page at 85 %. This incident is entirely
  preventable and recurs otherwise.
- **Bound container log rotation** if it is not already bounded.
- **Address the backup-location problem.** Backups on the same host as the data are a
  space problem *and* a recovery problem: a host loss takes both. An off-host destination
  solves both, and it is the highest-value infrastructure change in
  [backup-recovery.md](backup-recovery.md).
- Review growth projections: `db.stats()` per collection, month over month, and compare with
  the volume's rate of growth.

---

## Quick reference

| Symptom | Most likely | Section |
| --- | --- | --- |
| Authenticated routes 503, public reads `degraded` | Redis | §1 |
| Everything 503, `ams_ready == 0` | MongoDB | §2 |
| `INTERNAL_ERROR` with a stack | A bug | §3 |
| 401/429 on sign-in | Credential attack or a config change | §4 |
| Queue depth growing, nothing running | Worker | §5 |
| Latency up, MongoDB load up, hits down | A version-bump loop or eviction | §6 |
| Writes failing, mongod unhealthy | Disk | §7 |
| Users signed out with no pattern | Session eviction, or `SESSION_SECRET` changed | §1 or §6 |

**Before doing anything else:** capture the `requestId` of a failing request and `grep` it in
the API logs. It carries the method, the matched route, the error code, the status and the
stack, which determines which section of this document applies.
