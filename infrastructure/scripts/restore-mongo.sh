#!/usr/bin/env bash
#
# restore-mongo.sh — restore a `mongodump --gzip --archive` snapshot produced by
# backup-mongo.sh.
#
# This is a destructive operation: `mongorestore --drop` deletes every
# collection it is about to replace. It therefore refuses to do anything without
# an explicit confirmation (`--yes` or FORCE=1) and prints the plan first.
#
# Usage:
#   restore-mongo.sh [--yes] [--dry-run] [--archive FILE | --latest] [--help]
#
# Configuration (environment, also read from .env and
# infrastructure/docker/.env when present):
#   MONGODB_URI           Required. Target connection string; the database in its
#                         path is the restore target.
#   MONGODB_DB_NAME       Target database when the URI carries none.
#   BACKUP_DIR            Where --latest looks for archives (default:
#                         <repo>/infrastructure/backups).
#   ALLOW_DB_MISMATCH=1   Permit restoring an archive whose database differs from
#                         the target, remapping the namespaces onto the target.
#   FORCE=1               Same as --yes.
#   MONGO_TOOL_MODE       auto (default) | local | docker.
#   MONGORESTORE_BIN      mongorestore executable name (default: mongorestore).
#
# Credentials are never printed.
#
set -euo pipefail

SCRIPT_NAME="${0##*/}"
SCRIPT_DIR="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
REPO_ROOT="$(cd -- "$SCRIPT_DIR/../.." && pwd)"

DOCKER_COMPOSE_FILE="$REPO_ROOT/infrastructure/docker/docker-compose.yml"
BACKUP_DIR="${BACKUP_DIR:-$REPO_ROOT/infrastructure/backups}"
MONGORESTORE_BIN="${MONGORESTORE_BIN:-mongorestore}"
MONGO_TOOL_MODE="${MONGO_TOOL_MODE:-auto}"
ALLOW_DB_MISMATCH="${ALLOW_DB_MISMATCH:-0}"
FORCE="${FORCE:-0}"

ARCHIVE=""
USE_LATEST=0
CONFIRMED=0
DRY_RUN=0

usage() {
  cat <<'EOF'
restore-mongo.sh — restore a gzip archive snapshot with --drop.

Usage:
  restore-mongo.sh [options] [ARCHIVE]

Options:
  --archive FILE     Archive to restore (default: the newest archive in
                     BACKUP_DIR).
  --latest           Explicitly choose the newest archive in BACKUP_DIR.
  --yes              Confirm the destructive restore. Without it (or FORCE=1)
                     the plan is printed and nothing is restored.
  --dry-run          Print the plan and exit 0 without restoring.
  -h, --help         Show this help and exit.

Environment:
  MONGODB_URI           Required. Target connection string.
  MONGODB_DB_NAME       Target database when the URI carries none.
  BACKUP_DIR            Directory searched by --latest.
  ALLOW_DB_MISMATCH=1   Allow an archive from a different database and remap its
                        namespaces onto the target.
  FORCE=1               Same as --yes.
  MONGO_TOOL_MODE       auto | local | docker (default: auto).
  MONGORESTORE_BIN      mongorestore executable (default: mongorestore).

Exit status: 0 restored (or --dry-run), 1 restore failure, 2 refusal or usage
error (including a database mismatch without ALLOW_DB_MISMATCH=1).

WARNING: `mongorestore --drop` replaces the collections contained in the
archive. Restore into a scratch database first if you want to inspect the
contents (see verify-backup.sh).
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
    --yes)
      CONFIRMED=1
      shift
      ;;
    --dry-run)
      DRY_RUN=1
      shift
      ;;
    --latest)
      USE_LATEST=1
      shift
      ;;
    --archive)
      [ "$#" -ge 2 ] || fail_usage "--archive requires a value"
      ARCHIVE="$2"
      shift 2
      ;;
    --archive=*)
      ARCHIVE="${1#*=}"
      shift
      ;;
    -*)
      fail_usage "unknown option: $1 (try --help)"
      ;;
    *)
      [ -z "$ARCHIVE" ] || fail_usage "only one archive may be given (try --help)"
      ARCHIVE="$1"
      shift
      ;;
  esac
done

case "$FORCE" in
  1 | true | yes) CONFIRMED=1 ;;
esac

case "$ALLOW_DB_MISMATCH" in
  1 | true | yes) ALLOW_DB_MISMATCH=1 ;;
  *) ALLOW_DB_MISMATCH=0 ;;
esac

load_env_file "$REPO_ROOT/.env"
load_env_file "$REPO_ROOT/infrastructure/docker/.env"

MONGODB_URI="${MONGODB_URI:-}"
MONGODB_DB_NAME="${MONGODB_DB_NAME:-}"
BACKUP_DIR="${BACKUP_DIR:-$REPO_ROOT/infrastructure/backups}"
MONGO_TOOL_MODE="${MONGO_TOOL_MODE:-auto}"

[ -n "$MONGODB_URI" ] ||
  die "MONGODB_URI is not set. Export it or copy .env.example to .env (see infrastructure/README.md)."

case "$MONGO_TOOL_MODE" in
  auto | local | docker) ;;
  *) fail_usage "MONGO_TOOL_MODE must be one of: auto, local, docker" ;;
esac

# ---------------------------------------------------------------------------
# Resolve the archive
# ---------------------------------------------------------------------------
if [ -z "$ARCHIVE" ]; then
  [ -d "$BACKUP_DIR" ] || die "no archive given and $BACKUP_DIR does not exist"
  ARCHIVE="$(find "$BACKUP_DIR" -maxdepth 1 -type f -name '*.archive.gz' -print | sort | tail -n 1)"
  [ -n "$ARCHIVE" ] || die "no archive given and no *.archive.gz found in $BACKUP_DIR"
  USE_LATEST=1
fi

[ -f "$ARCHIVE" ] || die "archive not found: $ARCHIVE"
[ -s "$ARCHIVE" ] || die "archive is empty: $ARCHIVE"

ARCHIVE_DIR="$(cd -- "$(dirname -- "$ARCHIVE")" && pwd)"
ARCHIVE_NAME="${ARCHIVE##*/}"
ARCHIVE_PATH="$ARCHIVE_DIR/$ARCHIVE_NAME"

# ---------------------------------------------------------------------------
# Resolve the target database and compare it with the archive's database
# ---------------------------------------------------------------------------
URI_DATABASE=""
if [[ "$MONGODB_URI" =~ ^[a-z+]+://([^@/?#]*@)?[^/?#]+/([^?#]+) ]]; then
  URI_DATABASE="${BASH_REMATCH[2]}"
fi
TARGET_DB="${MONGODB_DB_NAME:-${URI_DATABASE:-bwu_ams}}"

# backup-mongo.sh names archives "<database>-<timestamp>.archive.gz", so the
# prefix identifies the database the archive came from.
SOURCE_DB="${ARCHIVE_NAME%%-*}"
case "$SOURCE_DB" in
  '' | "$ARCHIVE_NAME") SOURCE_DB="$TARGET_DB" ;;
esac

REMAPPING=0
if [ "$SOURCE_DB" != "$TARGET_DB" ]; then
  if [ "$ALLOW_DB_MISMATCH" -ne 1 ]; then
    printf '%s: refusing to restore: archive database "%s" does not match target database "%s"\n' \
      "$SCRIPT_NAME" "$SOURCE_DB" "$TARGET_DB" >&2
    printf '%s: set ALLOW_DB_MISMATCH=1 to restore anyway (namespaces are remapped onto the target)\n' \
      "$SCRIPT_NAME" >&2
    exit 2
  fi
  REMAPPING=1
fi

SIZE_HUMAN="$(du -h "$ARCHIVE_PATH" | cut -f1)"

printf '%s: plan\n' "$SCRIPT_NAME"
printf '  archive    : %s (%s)\n' "$ARCHIVE_PATH" "$SIZE_HUMAN"
printf '  from db    : %s\n' "$SOURCE_DB"
printf '  target db  : %s\n' "$TARGET_DB"
printf '  mode       : mongorestore --gzip --archive --drop'
if [ "$REMAPPING" -eq 1 ]; then
  printf ' --nsFrom %s.* --nsTo %s.*' "$SOURCE_DB" "$TARGET_DB"
fi
printf '\n'

if [ "$DRY_RUN" -eq 1 ]; then
  printf '%s: --dry-run: nothing was restored\n' "$SCRIPT_NAME"
  exit 0
fi

if [ "$CONFIRMED" -ne 1 ]; then
  printf '%s: refusing to restore without --yes (or FORCE=1); nothing was changed\n' \
    "$SCRIPT_NAME" >&2
  exit 2
fi

# ---------------------------------------------------------------------------
# Choose how to run mongorestore
# ---------------------------------------------------------------------------
compose() {
  docker compose -f "$DOCKER_COMPOSE_FILE" "$@"
}

if [ "$MONGO_TOOL_MODE" = "local" ]; then
  TOOL_MODE=local
elif [ "$MONGO_TOOL_MODE" = "docker" ]; then
  TOOL_MODE=docker
elif command -v "$MONGORESTORE_BIN" >/dev/null 2>&1; then
  TOOL_MODE=local
elif command -v docker >/dev/null 2>&1 && [ -f "$DOCKER_COMPOSE_FILE" ]; then
  TOOL_MODE=docker
else
  die "mongorestore was not found and the Compose fallback is unavailable. Install the MongoDB Database Tools or run the stack with docker compose."
fi

RESTORE_ARGS=("--gzip" "--drop")
if [ "$REMAPPING" -eq 1 ]; then
  RESTORE_ARGS+=("--nsFrom=${SOURCE_DB}.*" "--nsTo=${TARGET_DB}.*")
fi

printf '%s: restoring into %s with %s\n' "$SCRIPT_NAME" "$TARGET_DB" "$TOOL_MODE"

if [ "$TOOL_MODE" = "local" ]; then
  "$MONGORESTORE_BIN" --uri="$MONGODB_URI" "${RESTORE_ARGS[@]}" --archive="$ARCHIVE_PATH"
else
  command -v docker >/dev/null 2>&1 || die "docker is required for MONGO_TOOL_MODE=docker"
  [ -f "$DOCKER_COMPOSE_FILE" ] || die "compose file not found at $DOCKER_COMPOSE_FILE"
  compose ps --status running --services 2>/dev/null | grep -qx 'mongo' ||
    die "the 'mongo' Compose service is not running; start it with 'docker compose -f infrastructure/docker/docker-compose.yml up -d mongo'"

  if [[ "$MONGODB_URI" =~ ^([a-z+]+://)(([^@/?#]*@))?([^/?#]+)(.*)$ ]]; then
    IN_CONTAINER_URI="${BASH_REMATCH[1]}${BASH_REMATCH[2]}127.0.0.1:27017${BASH_REMATCH[5]}"
  else
    die "could not parse MONGODB_URI"
  fi

  # The archive is piped over stdin: it never has to be copied into the
  # container, and mongorestore's progress output cannot corrupt it.
  compose exec -T mongo mongorestore --uri="$IN_CONTAINER_URI" "${RESTORE_ARGS[@]}" --archive <"$ARCHIVE_PATH"
fi

printf '%s: restore finished; run verify-backup.sh to confirm the archive is usable\n' "$SCRIPT_NAME"
