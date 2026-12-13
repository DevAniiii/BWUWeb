# Backup and Recovery

**Status: verified** for the mechanism. `infrastructure/scripts/backup-mongo.sh`,
`restore-mongo.sh` and `verify-backup.sh` exist and were read directly; the commands below
are theirs. **Not verified:** no backup has been taken and no restore has been rehearsed —
no record of either exists in the repository. **Not implemented:** there is no scheduler,
so the backup interval is an operator responsibility, and there is no off-host copy, no
checksum manifest and no encryption in the backup path. Both are documented as gaps rather
than assumed.

## 1. What must be backed up, and what must not

| Store | Backed up? | Why |
| --- | --- | --- |
| MongoDB | **Yes, entirely** | Every academic fact: attendance, marks, enrolments, corrections, revisions, audit log, policies, schemes and job records |
| Redis | **Not by these scripts** | Everything in it is reconstructible (caches, version counters), reproducible (rate-limit counters) or disposable (sessions, idempotency keys, temporary codes). See [adr/0006](../adr/0006-redis-responsibilities.md). The local `redis.conf` does enable AOF — see §7 for the contradiction this creates |
| Uploaded CSV files | **No** | Imports are staged in `import_batches` inside MongoDB. The original file is not the durable artefact; the staged rows are |
| Container images and configuration | **Separately, by the operator** | Images by tag in a registry, environment and secrets in a secret store. Neither is in MongoDB |
| Logs | **By the operator if wanted** | Not part of the product's recovery story. The audit log is in MongoDB |

**A Redis data loss is not a data loss event.** It signs users out, empties the cache and
resets rate-limit windows. It does not lose an attendance record, a mark or a correction.

## 2. The mechanism, as implemented

### 2.1 Backup

`infrastructure/scripts/backup-mongo.sh`, invoked as `pnpm db:backup`.
Verified behaviour:

| Aspect | Implementation |
| --- | --- |
| Command | `mongodump --uri=<uri> --gzip --archive=<file> --quiet` |
| Output | A **single gzip archive**, `<database>-<YYYYmmddTHHMMSSZ>.archive.gz` |
| Default directory | `infrastructure/backups/` (git-ignored; the directory is created on demand and did not exist in the checkout) |
| Contents | Every collection plus its indexes |
| Oplog | **Not used.** The dump is not a point-in-time-consistent snapshot across collections; see §2.4 |
| Empty-dump guard | Yes — a failed `mongodump` removes the partial file and exits 1, and an archive that is missing or empty (`[ -s ]`) exits 1 |
| Credentials | The connection string is passed straight to `mongodump` and is **never echoed**, never written to a log and never included in the file name |
| Retention | Files older than `BACKUP_RETENTION_DAYS` (default **14**, `0` means older than 24 h) are deleted with `find -mtime +N -delete` |
| Does it copy off-host? | **No** |
| Does it write checksums? | **No** |
| Does it encrypt? | **No** — encryption is the destination's responsibility |
| Modes | `MONGO_TOOL_MODE=auto\|local\|docker`. `auto` prefers a local `mongodump` and falls back to running it **inside the Compose `mongo` container**, then copying the archive out with `docker compose cp`. Streaming over stdout is deliberately avoided because `mongodump`'s progress output would corrupt the archive |
| Configuration | Values are read from `.env` and `infrastructure/docker/.env` without overriding variables already exported, so an explicit environment always wins |
| Exit codes | 0 success, 1 failure, 2 usage error |

The Docker fallback rewrites only the **host** part of the connection string to
`127.0.0.1:27017`, preserving the credentials, database and options, so the dump is taken
with the same identity the API uses.

The exact command:

```bash
pnpm db:backup
# equivalent to:
bash infrastructure/scripts/backup-mongo.sh
```

With an explicit destination and retention window:

```bash
bash infrastructure/scripts/backup-mongo.sh \
  --output-dir /srv/ams-backups \
  --retention-days 30
```

`MONGODB_URI` is required and must be exported or present in `.env`. If the script has been
scheduled from cron, note that **cron does not read `.env`**; the variable must be exported
in the crontab environment or passed through a wrapper.

### 2.2 Restore

`infrastructure/scripts/restore-mongo.sh`, invoked as `pnpm db:restore`.
Verified behaviour:

| Aspect | Implementation |
| --- | --- |
| Command | `mongorestore --gzip --drop --archive=<file>` |
| Destructive | **Yes.** `--drop` replaces the collections contained in the archive |
| Confirmation | **Required.** Without `--yes` (or `FORCE=1`) the plan is printed and nothing is changed; exit 2 |
| Dry run | `--dry-run` prints the plan and exits 0 without touching the database |
| Archive selection | `--archive FILE`, or `--latest` / no argument for the newest `*.archive.gz` in `BACKUP_DIR` |
| Database mismatch | **Refused** by default. The archive's database is read from the file-name prefix; if it differs from the target, the script exits 2 unless `ALLOW_DB_MISMATCH=1`, in which case `--nsFrom`/`--nsTo` remap the namespaces |
| Docker mode | The archive is piped over **stdin**, so it never has to be copied into the container and progress output cannot corrupt it |
| Credentials | Never printed |
| Exit codes | 0 restored (or dry run), 1 restore failure, 2 refusal or usage error |

The exact procedure:

```bash
# 1. See what would happen. Changes nothing.
bash infrastructure/scripts/restore-mongo.sh --latest --dry-run

# 2. Restore. This is destructive and requires the explicit confirmation.
bash infrastructure/scripts/restore-mongo.sh --latest --yes

# 3. Prove the result is usable.
bash infrastructure/scripts/verify-backup.sh --latest
```

**The script restores over the target database. It does not restore into a scratch database
by itself** — it prints a warning pointing at `verify-backup.sh`, which does. Restoring over
the live database destroys the evidence of the original problem and leaves nothing to fall
back on if the archive is itself flawed. **Always verify into a scratch database first**
(§3), and use the restore script against live only once the archive is proven.

### 2.3 Verification

`infrastructure/scripts/verify-backup.sh` exists specifically because **an archive that has
never been restored is a hope, not a backup**. Verified behaviour:

1. Restores the archive into the scratch database `<MONGODB_DB_NAME>_restorecheck`
   (`VERIFY_DB_SUFFIX`), always remapping namespaces with `--nsFrom`/`--nsTo`.
2. Counts documents in every restored collection, or only those listed in
   `VERIFY_COLLECTIONS`, printing one `COLLECTION <name> <count>` line per collection.
3. Prints `TOTAL <n>`.
4. **Fails** (exit 1) if the archive restored no collections, if any collection could not be
   counted, or if the total document count is zero.
5. Drops the scratch database on exit unless `--keep` (or `KEEP_VERIFY_DB=1`) is given, so
   the check is safe to run repeatedly against a live deployment.
6. Requires a connection with **cluster-wide rights**, because creating and dropping the
   scratch database needs them. It uses `MONGODB_ADMIN_URI`, or builds an admin URI from
   `MONGO_INITDB_ROOT_USERNAME` and `MONGO_INITDB_ROOT_PASSWORD`, and falls back to the
   application connection string with an explicit failure rather than a silent one.
   `infrastructure/docker/.env.example` supplies `MONGODB_ADMIN_URI` for exactly this reason.

```bash
bash infrastructure/scripts/verify-backup.sh --latest
# verification PASSED: 27 collection(s), 41832 document(s) restored
```

That output is the evidence to record. A backup without a recorded verification is not a
backup.

### 2.4 What the mechanism does not provide

Stated plainly, because each of these limits the recovery guarantee:

| Limitation | Consequence |
| --- | --- |
| **No `--oplog`** | The dump is not point-in-time consistent across collections. A roster submission writes the session, its records and the session's embedded `counts`; a dump taken during that write could capture a partially applied roster. The exposure window is one write, not the whole dump, but it exists. **Using `mongodump --oplog` would close it**, because the deployment is already a replica set with an oplog |
| **No off-host copy** | The archive lands in `infrastructure/backups/`. A host loss loses the database **and** its backups. This is the most serious gap in the current implementation |
| **No checksums** | Corruption cannot be detected before a restore is attempted. `mongorestore` will usually fail on a truncated archive, but a silently corrupted document will not be caught |
| **No encryption** | The archive contains the full academic record and the password hashes. It must be encrypted by the destination, or the disk it lands on must be encrypted |
| **No scheduler** | Nothing in the repository runs the backup. There is no cron entry, no systemd timer and no Compose backup sidecar. **The backup interval — and therefore the RPO — is entirely an operator decision that has not been made** |
| **Retention is local only** | Pruning deletes from the local directory. It cannot manage retention in an off-host store, because there is no off-host store |

### 2.5 Schedule and retention

The product ships no schedule. This is the schedule to configure externally.

| Backup | Frequency | Retention | Destination | Notes |
| --- | --- | --- | --- | --- |
| Scheduled dump | Every 6 hours | 7 days | Local **plus** an off-host copy | Bounds the RPO to 6 hours. The local retention must exceed the off-host copy interval, or a dump is pruned before it is copied |
| Daily dump | Daily at a quiet hour | 30 days | Off-host object storage | The main recovery point |
| Pre-deployment dump | Before every release that runs a migration | 7 days | Off-host | A code rollback does not undo a data change |
| Pre-term-close dump | Once per academic term, after results are final | **Permanent** | Off-host, archived | The institutional record of a completed term |

Interaction with the product's own retention settings: `retention.auditLogRetentionDays`
(default 1825, `0` disables purge), `jobRetentionDays` (30) and
`notificationRetentionDays` (180) are **data** retention, not backup retention. Purging old
audit entries does not remove them from a backup taken before the purge, and a restore of an
older archive will reintroduce entries that were subsequently purged.

### 2.6 Monitoring the backup

These checks are the operator's, because the script does not perform them.

| Check | Alert condition |
| --- | --- |
| Last successful backup age | Older than 8 hours (the 6-hour interval plus slack) |
| Backup exit status | Any non-zero exit |
| Backup duration | A step change; the first sign of a data-volume problem |
| Backup size | A **decrease** of more than 20 % — a shrinking archive usually means the dump failed silently |
| Archive count in `BACKUP_DIR` | Zero, or unchanged across two intervals |
| Verification result | No recorded `verify-backup.sh` pass in the last 30 days |
| Off-host copy confirmation | A scheduled backup with no corresponding off-host object (only once the copy step exists) |

## 3. Verified-restore procedure

This is the procedure to follow and to record. It uses the scripts as they exist.

```bash
set -euo pipefail

# 0. Required: a privileged connection, because the scratch database must be
#    created and dropped.
export MONGODB_ADMIN_URI='mongodb://root:...@127.0.0.1:27017/?authSource=admin&directConnection=true'
export MONGODB_DB_NAME=bwu_ams

# 1. Take a fresh backup so the rehearsal starts from a known archive.
pnpm db:backup

# 2. Restore it into the scratch database and count documents. This is
#    non-destructive to the live database: the scratch database is dropped
#    afterwards unless --keep is passed.
bash infrastructure/scripts/verify-backup.sh --latest

# 3. Inspect the result by keeping the scratch database.
bash infrastructure/scripts/verify-backup.sh --latest --keep

# 4. Run the semantic spot-checks below against the scratch database
#    (bwu_ams_restorecheck).

# 5. When finished, drop the scratch database.
mongosh "$MONGODB_ADMIN_URI" --quiet \
  --eval "db.getSiblingDB('bwu_ams_restorecheck').dropDatabase()"
```

### Semantic verification checklist

`verify-backup.sh` proves the archive restores and contains documents. It does not prove the
documents are *correct*. Every one of these must also be true before a restore is trusted:

- [ ] Document counts are plausible against the pre-backup counts. **Record the pre-backup
      counts somewhere**, or this check is guesswork — which is itself a finding
- [ ] Every unique index exists on the restored database (see the query below)
- [ ] A spot-check attendance session's `counts` agrees with the number of
      `attendance_records` referencing it
- [ ] A sample published assessment's results are consistent with its definition's
      `maxMarks`, and no `marks` exceeds it
- [ ] An internal total recomputed from the restored results matches the total computed
      before the backup for at least one student — this exercises
      `packages/domain/src/assessment.ts` against restored data rather than merely counting
- [ ] A student's attendance percentage recomputed from the restored records is the same as
      before the backup — this exercises `attendance.ts` the same way
- [ ] A sign-in succeeds against the restored database using a known account, which proves
      the Argon2id digests survived
- [ ] The newest audit entry is close to the archive's timestamp, which proves the dump
      captured recent activity

The index check:

```javascript
// mongosh "$MONGODB_ADMIN_URI"
const db1 = db.getSiblingDB('bwu_ams_restorecheck');
const required = [
  ['users', 'uniq_email'],
  ['attendance_policies', 'uniq_scope_ref'],
  ['assessment_schemes', 'uniq_scope_ref'],
];
for (const [coll, name] of required) {
  const found = db1.getCollection(coll).getIndexes().some((i) => i.name === name);
  print(`${found ? 'OK  ' : 'MISS'} ${coll}.${name}`);
}
print('collections: ' + db1.getCollectionNames().length);
```

If any check fails, **the archive is not usable.** Investigate before relying on it, and
record the failure as an incident even though nothing in production was affected.

### Rehearsal schedule

| Activity | Frequency | Evidence to record |
| --- | --- | --- |
| `verify-backup.sh` against the newest archive | Weekly, automatically if possible | Exit status and the `verification PASSED: N collection(s), M document(s)` line |
| Full semantic checklist against a kept scratch database | Monthly | Date, archive timestamp, counts, the two recomputation checks, who performed it |
| Full restore rehearsal into a separate environment, followed by the deployment smoke test | Quarterly | As above, plus the measured duration |
| Disaster-recovery rehearsal using §5 | Annually, and after any topology change | As above, plus every step that differed from the runbook |

**No entry on this schedule has been performed yet.**

## 4. RPO and RTO — an honest statement

The deployment runs a **single-node MongoDB replica set**. This section exists because a
single-node setup cannot promise what a three-node cluster can, and because the phrase
"replica set" is easily misread as "redundant".

| Metric | What can honestly be promised | Depends on | Caveats |
| --- | --- | --- | --- |
| **RPO** | **Undefined until a schedule is configured.** With the documented 6-hourly schedule it would be up to 6 hours; with the default local retention of 14 days and no schedule, there is no bound at all | A scheduler existing, the script succeeding, and an off-host copy | Nothing in the repository runs the backup. The RPO is currently whatever the last manual run was |
| **RPO, catastrophic host loss** | Everything since the last **off-host** copy — which currently does not exist, so a host loss loses the database **and every archive on that host** | An off-host copy step | The most serious gap in the recovery story |
| **RTO** | **Target 2 hours**, of which the restore itself is a fraction; **not measured** | Archive size, host throughput, whether the destination already exists, and rehearsal | 2 hours is a planning target. Only a rehearsed restore with a recorded duration turns it into a claim |
| **Consistency of the recovery point** | Per-collection, not point-in-time across collections | The absence of `--oplog` | A dump taken during a multi-document write can capture a partially applied roster |
| **RPO for Redis** | Irrelevant | — | Sessions, caches and counters are lost and rebuilt. Users are signed out |
| **Availability** | **No guarantee** | — | A single-node replica set has no failover, no secondary to promote and no redundancy. If the MongoDB host is lost, the system is down until it is restored or replaced. Scaling the API horizontally does **not** change this |

**What the single-node replica set buys:** transactions. A multi-document write is atomic,
so a roster submission cannot be half-applied and a publication cannot mark some results and
not others. **What it does not buy:** any availability.

**The highest-value infrastructure change available** is a three-member replica set or a
managed MongoDB service with automatic failover. It would give a failover RTO measured in
seconds and would preserve the oplog for true point-in-time restore. It is the first item on
any reliability roadmap and is recorded in
[KNOWN-LIMITATIONS.md](../KNOWN-LIMITATIONS.md).

## 5. Disaster-recovery runbook

Work top to bottom. At each **decision point**, record what was observed and what was
chosen; a recovery with no record cannot be reviewed.

```mermaid
flowchart TD
    Start["Incident: data loss or corruption suspected"] --> Stop["1. Stop writes.<br/>Scale api to 0 or remove it from the proxy.<br/>Stop the worker."]
    Stop --> Assess["2. Assess: what is affected, and how?"]
    Assess --> Q1{"Cause: a code bug,<br/>a bad migration,<br/>or storage loss?"}

    Q1 -->|"Code or configuration"| Q2{"Reversible through the API?<br/>(policy, scheme, permissions,<br/>a mis-archived record)"}
    Q2 -->|Yes| Revert["Revert through the API.<br/>Verify. Resume."]
    Q2 -->|No| Scope["Identify the affected collections<br/>and the time window"]

    Q1 -->|"Storage loss"| Infra["Provision or restore the host,<br/>recreate the replica set,<br/>then restore"]

    Scope --> Q3{"Repairable by copying records<br/>back from a verified restore?"}
    Q3 -->|Yes| Selective["verify-backup.sh --keep into a scratch DB,<br/>run the semantic checks,<br/>copy the correct records back,<br/>recompute derived values. Resume."]
    Q3 -->|"No — widespread"| Full["Full restore:<br/>restore-mongo.sh --latest --yes,<br/>recreate indexes,<br/>run the semantic checks, resume"]

    Infra --> Full
    Selective --> Verify["Semantic verification checklist"]
    Full --> Verify
    Verify --> Resume["3. Resume serving.<br/>Start the worker last.<br/>Return the API to the pool.<br/>Bump cache group versions."]
    Resume --> Post["4. Post-incident.<br/>Preserve the failed state,<br/>write it up, fix the cause,<br/>rehearse the restore again"]
    Revert --> Post
```

### Decision points

| # | Decision | How to decide | Cost of choosing wrong |
| --- | --- | --- | --- |
| 1 | **Stop writes immediately?** | Yes, unless the system is already down. Continuing to write over a corrupted state makes every later restore lose more data | A wider loss window, and recoverable state overwritten |
| 2 | **Is a restore needed at all?** | Ask whether the damage is data or configuration. A wrong attendance policy, a wrong permission bundle, a mistakenly archived record or a bad scheme are reversible through the API with an audit trail. A corrupted or purged record is not | An unnecessary restore loses every academic write since the archive — far more damage than the original fault |
| 3 | **Selective copy-back or full restore?** | Selective if the damage is confined to identifiable records and a scratch restore can reconstruct them. Full only if the damage is widespread, the schema is affected, or the affected set cannot be enumerated | A full restore for one bad record is an outage plus data loss; a selective copy-back for widespread corruption leaves inconsistencies that surface later |
| 4 | **Which archive?** | The most recent one that **passes `verify-backup.sh` and the semantic checklist**, with a timestamp before the fault. A backup taken after a corruption began contains the corruption | Restoring a faulty archive is a second incident |
| 5 | **Verify into scratch before restoring to live?** | **Always.** `verify-backup.sh --keep` is the mechanism; `restore-mongo.sh` restores over the target | Restoring over live destroys the evidence, and a flawed archive leaves nothing to fall back on |
| 6 | **Is there an off-host archive?** | If the host itself is the loss, the local `infrastructure/backups/` directory is gone too. **If no off-host copy was ever made, there is no recovery from host loss** | Total loss of the academic record. This is the decision that exposes the off-host gap, and it must be made honestly rather than optimistically |
| 7 | **Worker before or after verification?** | After. A running worker claims jobs against a half-restored database | Jobs write derived or notification state against an inconsistent dataset |
| 8 | **Who is told?** | Immediately, and before attempting a fix. An examination office needs to know whether results are affected, and students will notice a portal that is down during a submission window | Silent downtime during a marks-entry or publication window generates its own incident |

### Recovery hazards specific to this product

| Hazard | Why | Mitigation |
| --- | --- | --- |
| **Derived values disagree after a selective repair** | Percentages and internal totals are computed at read time, so they will be *correct* for the data present — but a selectively copied-back attendance record can leave a session's embedded `counts` inconsistent with its records | Recompute the session's `counts` from its records after any selective restore, and bump the `attendance` and `assessments` cache group versions |
| **The cache serves pre-incident values** | Redis still holds values computed from the state before the restore | Bump the affected group versions or run the administrative purge **before** returning the API to the pool |
| **Sessions reference accounts that no longer exist** | Restoring an older `users` collection while Redis holds newer sessions | `tokenVersion` mismatches will reject most sessions; clear the session namespace if behaviour is confusing |
| **A published assessment is rolled back** | The archive predates a publication that students have already seen | This is a communication event, not only a technical one. The restored audit log will show the older state; notify the examination office |
| **The audit log is rolled back too** | It lives in the same database, so it is restored to the same point | Record the incident, the restore and its justification out of band, and write a summary audit entry after recovery |
| **Job leases point at a dead worker** | `lockedBy` and `leaseExpiresAt` are restored with the jobs | Leases expire on their own within `JOBS_LEASE_MS`; a job running at the archive point will be retried, which requires the handler to be idempotent |
| **Indexes missing after a hand-copied collection** | `mongorestore` recreates indexes from the archive, but a manual `mongoexport`/`mongoimport` or a hand-copied collection does not carry them | Run the index check in §3, and `pnpm db:indexes` after any full restore |
| **The scratch database is left behind** | `--keep` is useful for inspection but easy to forget | Drop `bwu_ams_restorecheck` when finished; a forgotten scratch database is both storage and a data-protection concern |

## 6. What this document cannot promise

- **No backup has been taken.** No archive exists in `infrastructure/backups/`, which did
  not exist in the checkout.
- **No restore has been rehearsed.** No verification record exists.
- **There is no scheduler**, so the RPO is currently unbounded.
- **There is no off-host copy**, so a host loss is a total loss of the academic record and
  its backups.
- **The archive is not point-in-time consistent** across collections, because `--oplog` is
  not used.
- **The backup is not checksummed or encrypted** by the scripts; both are the destination's
  responsibility.
- **RTO is a planning target of 2 hours** and has not been measured.
- **A single-node MongoDB has no failover.** Availability depends on one host, and the API's
  horizontal scalability does not change that.

Until a backup has been scheduled, copied off-host, restored and verified, the honest
summary is: **the mechanism is implemented and the procedure is written, but the recovery
capability is not demonstrated.**

## 7. An inconsistency in the Redis configuration

`infrastructure/docker/redis/redis.conf` enables AOF (`appendonly yes`,
`appendfsync everysec`) and states that "this instance stores a durable job queue and
sessions". The Compose header comment repeats "the durable job queue".

This **contradicts the documented architecture**. ADR
[0007](../adr/0007-background-job-execution.md) and
[0006](../adr/0006-redis-responsibilities.md), the `jobs.ts` contract comment and
[../architecture/caching-strategy.md](../architecture/caching-strategy.md) all state that
authoritative job state lives in MongoDB and that Redis carries only a wake-up signal,
precisely because the managed instance's `volatile-lru` policy can evict a queued job. If
Redis held the authoritative queue, that whole decision would be void.

The AOF setting itself is harmless — it improves local durability for sessions and counters.
The **description** is what is wrong, and it matters, because an operator reading only the
infrastructure files would believe that Redis needs backing up and that an eviction is a data
loss. It does not, and it is not. The correct description is: Redis holds sessions, caches,
rate-limit counters, idempotency keys and version counters, and AOF reduces the chance of
losing a session on restart. See [KNOWN-LIMITATIONS.md](../KNOWN-LIMITATIONS.md).
