#!/usr/bin/env bash
#
# backup-mongo.sh — take a compressed, timestamped MongoDB snapshot and prune
# old snapshots.
#
# The snapshot is a single gzip archive produced by `mongodump --gzip --archive`,
# which captures every collection plus the indexes, and can be restored with a
# single command (`restore-mongo.sh`). Snapshots land in
# `infrastructure/backups/` (git-ignored) as `<database>-<UTC timestamp>.archive.gz`.
#
# The script prefers a local `mongodump`. When the MongoDB Database Tools are not
# installed it falls back to running mongodump inside the Compose `mongo`
# container, which is how most developers and CI runners will use it.
#
# Credentials are never printed: the connection string is passed straight to
# mongodump and is not echoed, not written to a log and not included in the file
# name.
#
# Usage:
#   backup-mongo.sh [--help]
#
# Configuration (environment, also read from .env and
# infrastructure/docker/.env when present):
#   MONGODB_URI            Required. Connection string to back up.
#   MONGODB_DB_NAME        Used to name the archive (default: from the URI, else
#                          bwu_ams).
#   BACKUP_DIR             Destination directory (default:
#                          <repo>/infrastructure/backups).
#   BACKUP_RETENTION_DAYS  Delete archives older than this many days
#                          (default: 14; 0 deletes anything older than 24 h).
#   MONGO_TOOL_MODE        auto (default) | local | docker.
#   MONGODUMP_BIN          mongodump executable name (default: mongodump).
#
set -euo pipefail

SCRIPT_NAME="${0##*/}"
SCRIPT_DIR="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
REPO_ROOT="$(cd -- "$SCRIPT_DIR/../.." && pwd)"

DOCKER_COMPOSE_FILE="$REPO_ROOT/infrastructure/docker/docker-compose.yml"
BACKUP_DIR="${BACKUP_DIR:-$REPO_ROOT/infrastructure/backups}"
BACKUP_RETENTION_DAYS="${BACKUP_RETENTION_DAYS:-14}"
MONGODUMP_BIN="${MONGODUMP_BIN:-mongodump}"
MONGO_TOOL_MODE="${MONGO_TOOL_MODE:-auto}"

usage() {
  cat <<'EOF'
backup-mongo.sh — write a compressed MongoDB snapshot and prune old ones.

Usage:
  backup-mongo.sh [options]

Options:
  --output-dir DIR         Destination directory (default: BACKUP_DIR, else
                           <repo>/infrastructure/backups).
  --retention-days DAYS    Delete archives older than DAYS (default:
                           BACKUP_RETENTION_DAYS, else 14).
  -h, --help               Show this help and exit.

Environment:
  MONGODB_URI              Required. Connection string to back up.
  MONGODB_DB_NAME          Archive name prefix (default: URI database, else
                           bwu_ams).
  BACKUP_DIR               Destination directory.
  BACKUP_RETENTION_DAYS    Retention window in days (default 14).
  MONGO_TOOL_MODE          auto | local | docker (default: auto).
  MONGODUMP_BIN            mongodump executable (default: mongodump).

Output: <BACKUP_DIR>/<database>-<YYYYmmddTHHMMSSZ>.archive.gz, restored with
restore-mongo.sh. The connection string is never echoed.

Exit status: 0 success, 1 failure, 2 usage error.
EOF
}

die() {
  printf '%s: %s\n' "$SCRIPT_NAME" "$*" >&2
  exit 1
}

fail_usage() {
  printf '%s: %s\n' "$SCRIPT_NAME" "$*" >&2
  exit 2
}

# load_env_file FILE — export KEY=VALUE pairs from a dotenv file without
# overwriting variables that are already set. Never evaluates the file.
load_env_file() {
  local file="$1" line key value
  [ -f "$file" ] || return 0
  while IFS= read -r line || [ -n "$line" ]; do
    case "$line" in
      '' | '#'*) continue ;;
    esac
    line="${line#export }"
    case "$line" in
      *=*) ;;
      *) continue ;;
    esac
    key="${line%%=*}"
    value="${line#*=}"
    case "$key" in
      '' | *[!A-Za-z0-9_]*) continue ;;
      [0-9]*) continue ;;
    esac
    value="${value%\"}"
    value="${value#\"}"
    value="${value%\'}"
    value="${value#\'}"
    if [ -z "${!key:-}" ]; then
      export "$key=$value"
    fi
  done <"$file"
}

while [ "$#" -gt 0 ]; do
  case "$1" in
    -h | --help)
      usage
      exit 0
      ;;
    --output-dir)
      [ "$#" -ge 2 ] || fail_usage "--output-dir requires a value"
      BACKUP_DIR="$2"
      shift 2
      ;;
    --output-dir=*)
      BACKUP_DIR="${1#*=}"
      shift
      ;;
    --retention-days)
      [ "$#" -ge 2 ] || fail_usage "--retention-days requires a value"
      BACKUP_RETENTION_DAYS="$2"
      shift 2
      ;;
    --retention-days=*)
      BACKUP_RETENTION_DAYS="${1#*=}"
      shift
      ;;
    -*)
      fail_usage "unknown option: $1 (try --help)"
      ;;
    *)
      fail_usage "unexpected argument: $1 (try --help)"
      ;;
  esac
done

load_env_file "$REPO_ROOT/.env"
load_env_file "$REPO_ROOT/infrastructure/docker/.env"

MONGODB_URI="${MONGODB_URI:-}"
MONGODB_DB_NAME="${MONGODB_DB_NAME:-}"
BACKUP_DIR="${BACKUP_DIR:-$REPO_ROOT/infrastructure/backups}"
BACKUP_RETENTION_DAYS="${BACKUP_RETENTION_DAYS:-14}"
MONGO_TOOL_MODE="${MONGO_TOOL_MODE:-auto}"

[ -n "$MONGODB_URI" ] || die "MONGODB_URI is not set. Export it or copy .env.example to .env (see infrastructure/README.md)."

case "$BACKUP_RETENTION_DAYS" in
  '' | *[!0-9]*) fail_usage "BACKUP_RETENTION_DAYS must be a non-negative integer" ;;
esac

case "$MONGO_TOOL_MODE" in
  auto | local | docker) ;;
  *) fail_usage "MONGO_TOOL_MODE must be one of: auto, local, docker" ;;
esac

# Database name: explicit setting, else the one in the URI, else the default.
if [ -z "$MONGODB_DB_NAME" ]; then
  if [[ "$MONGODB_URI" =~ ^[a-z+]+://([^@/?#]*@)?[^/?#]+/([^?#]+) ]]; then
    MONGODB_DB_NAME="${BASH_REMATCH[2]}"
  fi
fi
MONGODB_DB_NAME="${MONGODB_DB_NAME:-bwu_ams}"

case "$MONGODB_DB_NAME" in
  *[!A-Za-z0-9_.-]*) fail_usage "MONGODB_DB_NAME contains unsupported characters" ;;
esac

# ---------------------------------------------------------------------------
# Choose how to run mongodump
# ---------------------------------------------------------------------------
compose() {
  docker compose -f "$DOCKER_COMPOSE_FILE" "$@"
}

if [ "$MONGO_TOOL_MODE" = "local" ]; then
  TOOL_MODE=local
elif [ "$MONGO_TOOL_MODE" = "docker" ]; then
  TOOL_MODE=docker
elif command -v "$MONGODUMP_BIN" >/dev/null 2>&1; then
  TOOL_MODE=local
elif command -v docker >/dev/null 2>&1 && [ -f "$DOCKER_COMPOSE_FILE" ]; then
  TOOL_MODE=docker
else
  die "mongodump was not found and the Compose fallback is unavailable. Install the MongoDB Database Tools or run the stack with docker compose."
fi

if [ "$TOOL_MODE" = "docker" ]; then
  command -v docker >/dev/null 2>&1 ||
    die "docker is required for MONGO_TOOL_MODE=docker"
  [ -f "$DOCKER_COMPOSE_FILE" ] ||
    die "compose file not found at $DOCKER_COMPOSE_FILE"
  compose ps --status running --services 2>/dev/null | grep -qx 'mongo' ||
    die "the 'mongo' Compose service is not running; start it with 'docker compose -f infrastructure/docker/docker-compose.yml up -d mongo'"
  # Inside the mongo container the database is always local; only the host part
  # of the connection string needs rewriting. Credentials, database and options
  # are preserved so the dump is taken with the same identity the API uses.
  if [[ "$MONGODB_URI" =~ ^([a-z+]+://)(([^@/?#]*@))?([^/?#]+)(.*)$ ]]; then
    IN_CONTAINER_URI="${BASH_REMATCH[1]}${BASH_REMATCH[2]}127.0.0.1:27017${BASH_REMATCH[5]}"
  else
    die "could not parse MONGODB_URI"
  fi
fi

mkdir -p "$BACKUP_DIR"
[ -d "$BACKUP_DIR" ] || die "could not create backup directory $BACKUP_DIR"
[ -w "$BACKUP_DIR" ] || die "backup directory $BACKUP_DIR is not writable"

TIMESTAMP="$(date -u +%Y%m%dT%H%M%SZ)"
ARCHIVE="$BACKUP_DIR/${MONGODB_DB_NAME}-${TIMESTAMP}.archive.gz"

printf '%s: dumping database %s with %s\n' "$SCRIPT_NAME" "$MONGODB_DB_NAME" "$TOOL_MODE"

if [ "$TOOL_MODE" = "local" ]; then
  if ! "$MONGODUMP_BIN" --uri="$MONGODB_URI" --gzip --archive="$ARCHIVE" --quiet; then
    rm -f "$ARCHIVE"
    die "mongodump failed; no archive was written"
  fi
else
  # The archive is written inside the container and copied out afterwards:
  # streaming it over stdout risks mixing mongodump's progress output into the
  # archive.
  REMOTE_ARCHIVE="/tmp/ams-backup-$$.archive.gz"
  cleanup_remote() {
    compose exec -T mongo rm -f "$REMOTE_ARCHIVE" >/dev/null 2>&1 || true
  }
  trap cleanup_remote EXIT
  if ! compose exec -T mongo mongodump --uri="$IN_CONTAINER_URI" --gzip --archive="$REMOTE_ARCHIVE" --quiet; then
    die "mongodump failed inside the mongo container; no archive was written"
  fi
  if ! compose cp "mongo:$REMOTE_ARCHIVE" "$ARCHIVE" >/dev/null; then
    rm -f "$ARCHIVE"
    die "could not copy the archive out of the mongo container"
  fi
fi

[ -s "$ARCHIVE" ] || die "the backup archive is missing or empty: $ARCHIVE"

# ---------------------------------------------------------------------------
# Retention
# ---------------------------------------------------------------------------
PRUNED="$(find "$BACKUP_DIR" -maxdepth 1 -type f -name '*.archive.gz' -mtime "+$BACKUP_RETENTION_DAYS" -print -delete || true)"
if [ -n "$PRUNED" ]; then
  PRUNED_COUNT="$(printf '%s\n' "$PRUNED" | wc -l | tr -d ' ')"
else
  PRUNED_COUNT=0
fi

SIZE_HUMAN="$(du -h "$ARCHIVE" | cut -f1)"
SIZE_BYTES="$(wc -c <"$ARCHIVE" | tr -d ' ')"
TOTAL_COUNT="$(find "$BACKUP_DIR" -maxdepth 1 -type f -name '*.archive.gz' | wc -l | tr -d ' ')"

printf '%s: wrote %s (%s, %s bytes)\n' "$SCRIPT_NAME" "$ARCHIVE" "$SIZE_HUMAN" "$SIZE_BYTES"
printf '%s: %s archive(s) retained (retention %s day(s)); pruned %s\n' \
  "$SCRIPT_NAME" "$TOTAL_COUNT" "$BACKUP_RETENTION_DAYS" "$PRUNED_COUNT"
