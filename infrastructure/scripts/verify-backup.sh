#!/usr/bin/env bash
#
# verify-backup.sh — prove that a backup can actually be restored.
#
# An archive that has never been restored is a hope, not a backup. This script
# restores the newest snapshot into the scratch database
# "<MONGODB_DB_NAME>_restorecheck", counts the documents in the restored
# collections, prints the result, and then drops the scratch database so the
# check can run repeatedly against a live deployment.
#
# Usage:
#   verify-backup.sh [--archive FILE | --latest] [--keep] [--help]
#
# Configuration (environment, also read from .env and
# infrastructure/docker/.env when present):
#   MONGODB_URI               Connection string used when no admin URI is set.
#   MONGODB_ADMIN_URI         Privileged connection string. The scratch database
#                             has to be created and dropped, so an account with
#                             cluster-wide rights (the Compose root user) is
#                             normally required.
#   MONGO_INITDB_ROOT_USERNAME / MONGO_INITDB_ROOT_PASSWORD
#                             Used to build an admin URI when MONGODB_ADMIN_URI
#                             is not supplied.
#   MONGODB_DB_NAME           Base name of the scratch database
#                             (default: from the URI, else bwu_ams).
#   BACKUP_DIR                Where --latest looks for archives.
#   VERIFY_DB_SUFFIX          Scratch database suffix (default: _restorecheck).
#   VERIFY_COLLECTIONS        Comma-separated collections to count (default:
#                             every collection found in the restored database).
#   KEEP_VERIFY_DB=1          Do not drop the scratch database (same as --keep).
#   MONGO_TOOL_MODE           auto (default) | local | docker.
#
# Exit status: 0 the archive restored and contained documents, 1 verification
# failed, 2 usage error.
#
set -euo pipefail

SCRIPT_NAME="${0##*/}"
SCRIPT_DIR="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
REPO_ROOT="$(cd -- "$SCRIPT_DIR/../.." && pwd)"

DOCKER_COMPOSE_FILE="$REPO_ROOT/infrastructure/docker/docker-compose.yml"
BACKUP_DIR="${BACKUP_DIR:-$REPO_ROOT/infrastructure/backups}"
MONGORESTORE_BIN="${MONGORESTORE_BIN:-mongorestore}"
MONGO_TOOL_MODE="${MONGO_TOOL_MODE:-auto}"
VERIFY_DB_SUFFIX="${VERIFY_DB_SUFFIX:-_restorecheck}"
KEEP_VERIFY_DB="${KEEP_VERIFY_DB:-0}"
VERIFY_COLLECTIONS="${VERIFY_COLLECTIONS:-}"

ARCHIVE=""
KEEP=0

usage() {
  cat <<'EOF'
verify-backup.sh — restore the newest archive into a scratch database, count
documents, then drop it.

Usage:
  verify-backup.sh [options]

Options:
  --archive FILE    Archive to verify (default: the newest in BACKUP_DIR).
  --latest          Explicitly choose the newest archive in BACKUP_DIR.
  --keep            Keep the scratch database after verification (debugging).
  -h, --help        Show this help and exit.

Environment:
  MONGODB_URI / MONGODB_ADMIN_URI / MONGO_INITDB_ROOT_USERNAME /
  MONGO_INITDB_ROOT_PASSWORD   Connection settings. Creating and dropping the
                               scratch database needs an account with
                               cluster-wide rights.
  MONGODB_DB_NAME              Base name of the scratch database.
  VERIFY_DB_SUFFIX             Scratch suffix (default: _restorecheck).
  VERIFY_COLLECTIONS           Comma-separated collections to count.
  KEEP_VERIFY_DB=1             Same as --keep.
  MONGO_TOOL_MODE              auto | local | docker (default: auto).

The restored database is dropped unless --keep is given, so the script is safe
to run against a live deployment. Credentials are never printed.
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

percent_encode() {
  local value="$1" out="" char encoded i
  for ((i = 0; i < ${#value}; i++)); do
    char="${value:i:1}"
    case "$char" in
      [A-Za-z0-9.~_-]) out+="$char" ;;
      *)
        printf -v encoded '%%%02X' "'$char"
        out+="$encoded"
        ;;
    esac
  done
  printf '%s' "$out"
}

# strip_database_from_uri URI — drop the /database path. The namespace mapping
# used here (--nsFrom/--nsTo) is incompatible with a default database in the
# connection string, and mongosh selects the database explicitly anyway.
strip_database_from_uri() {
  local uri="$1"
  if [[ "$uri" =~ ^([a-z+]+://)(([^@/?#]*@))?([^/?#]+)(/([^?#]*))?(\?.*)?$ ]]; then
    printf '%s%s%s%s' "${BASH_REMATCH[1]}" "${BASH_REMATCH[2]}" "${BASH_REMATCH[4]}" "${BASH_REMATCH[7]:-}"
  else
    printf '%s' "$uri"
  fi
}

while [ "$#" -gt 0 ]; do
  case "$1" in
    -h | --help)
      usage
      exit 0
      ;;
    --keep)
      KEEP=1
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
    --latest)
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

case "$KEEP_VERIFY_DB" in
  1 | true | yes) KEEP=1 ;;
esac

load_env_file "$REPO_ROOT/.env"
load_env_file "$REPO_ROOT/infrastructure/docker/.env"

MONGODB_URI="${MONGODB_URI:-}"
MONGODB_ADMIN_URI="${MONGODB_ADMIN_URI:-}"
MONGO_INITDB_ROOT_USERNAME="${MONGO_INITDB_ROOT_USERNAME:-}"
MONGO_INITDB_ROOT_PASSWORD="${MONGO_INITDB_ROOT_PASSWORD:-}"
MONGODB_DB_NAME="${MONGODB_DB_NAME:-}"
BACKUP_DIR="${BACKUP_DIR:-$REPO_ROOT/infrastructure/backups}"
MONGO_TOOL_MODE="${MONGO_TOOL_MODE:-auto}"
VERIFY_DB_SUFFIX="${VERIFY_DB_SUFFIX:-_restorecheck}"
VERIFY_COLLECTIONS="${VERIFY_COLLECTIONS:-}"

[ -n "$MONGODB_URI" ] || [ -n "$MONGODB_ADMIN_URI" ] ||
  die "set MONGODB_URI (or MONGODB_ADMIN_URI); see infrastructure/README.md"

case "$MONGO_TOOL_MODE" in
  auto | local | docker) ;;
  *) fail_usage "MONGO_TOOL_MODE must be one of: auto, local, docker" ;;
esac

# ---------------------------------------------------------------------------
# Resolve the archive and the database names
# ---------------------------------------------------------------------------
if [ -z "$ARCHIVE" ]; then
  [ -d "$BACKUP_DIR" ] || die "no archive given and $BACKUP_DIR does not exist"
  ARCHIVE="$(find "$BACKUP_DIR" -maxdepth 1 -type f -name '*.archive.gz' -print | sort | tail -n 1)"
  [ -n "$ARCHIVE" ] || die "no archive given and no *.archive.gz found in $BACKUP_DIR"
fi
[ -f "$ARCHIVE" ] || die "archive not found: $ARCHIVE"
[ -s "$ARCHIVE" ] || die "archive is empty: $ARCHIVE"
ARCHIVE_DIR="$(cd -- "$(dirname -- "$ARCHIVE")" && pwd)"
ARCHIVE_PATH="$ARCHIVE_DIR/${ARCHIVE##*/}"
ARCHIVE_NAME="${ARCHIVE##*/}"

URI_DATABASE=""
if [[ "$MONGODB_URI" =~ ^[a-z+]+://([^@/?#]*@)?[^/?#]+/([^?#]+) ]]; then
  URI_DATABASE="${BASH_REMATCH[2]}"
fi
BASE_DB="${MONGODB_DB_NAME:-${URI_DATABASE:-bwu_ams}}"
SCRATCH_DB="${BASE_DB}${VERIFY_DB_SUFFIX}"
SOURCE_DB="${ARCHIVE_NAME%%-*}"
case "$SOURCE_DB" in
  '' | "$ARCHIVE_NAME") SOURCE_DB="$BASE_DB" ;;
esac

for identifier in "$SCRATCH_DB" "$SOURCE_DB"; do
  case "$identifier" in
    *[!A-Za-z0-9_.-]*) fail_usage "database name '$identifier' contains unsupported characters" ;;
  esac
done

# ---------------------------------------------------------------------------
# Choose the tool mode and the privileged connection string
# ---------------------------------------------------------------------------
compose() {
  docker compose -f "$DOCKER_COMPOSE_FILE" "$@"
}

if [ "$MONGO_TOOL_MODE" = "local" ]; then
  TOOL_MODE=local
elif [ "$MONGO_TOOL_MODE" = "docker" ]; then
  TOOL_MODE=docker
elif command -v "$MONGORESTORE_BIN" >/dev/null 2>&1 && command -v mongosh >/dev/null 2>&1; then
  TOOL_MODE=local
elif command -v docker >/dev/null 2>&1 && [ -f "$DOCKER_COMPOSE_FILE" ]; then
  TOOL_MODE=docker
else
  die "mongorestore/mongosh were not found and the Compose fallback is unavailable. Install the MongoDB Database Tools or run the stack with docker compose."
fi

HOST_PORT=""
if [[ "$MONGODB_URI" =~ ^[a-z+]+://([^@/?#]*@)?([^/?#]+) ]]; then
  HOST_PORT="${BASH_REMATCH[2]}"
fi

if [ -n "$MONGODB_ADMIN_URI" ]; then
  ADMIN_URI="$MONGODB_ADMIN_URI"
elif [ -n "$HOST_PORT" ] && [ -n "$MONGO_INITDB_ROOT_USERNAME" ] && [ -n "$MONGO_INITDB_ROOT_PASSWORD" ]; then
  ADMIN_URI="mongodb://$(percent_encode "$MONGO_INITDB_ROOT_USERNAME"):$(percent_encode "$MONGO_INITDB_ROOT_PASSWORD")@${HOST_PORT}/?authSource=admin&directConnection=true"
else
  # Falls back to the application connection string. The scratch database
  # requires cluster-wide rights, so this is expected to fail on a locked-down
  # deployment; the failure is explicit rather than silent.
  ADMIN_URI="$MONGODB_URI"
fi
ADMIN_URI="$(strip_database_from_uri "$ADMIN_URI")"

if [ "$TOOL_MODE" = "docker" ]; then
  command -v docker >/dev/null 2>&1 || die "docker is required for MONGO_TOOL_MODE=docker"
  compose ps --status running --services 2>/dev/null | grep -qx 'mongo' ||
    die "the 'mongo' Compose service is not running; start it with 'docker compose -f infrastructure/docker/docker-compose.yml up -d mongo'"
  if [[ "$ADMIN_URI" =~ ^([a-z+]+://)(([^@/?#]*@))?([^/?#]+)(.*)$ ]]; then
    IN_CONTAINER_ADMIN_URI="${BASH_REMATCH[1]}${BASH_REMATCH[2]}127.0.0.1:27017${BASH_REMATCH[5]}"
  else
    die "could not parse the admin connection string"
  fi
fi

printf '%s: verifying %s (%s) in scratch database %s\n' \
  "$SCRIPT_NAME" "$ARCHIVE_PATH" "$(du -h "$ARCHIVE_PATH" | cut -f1)" "$SCRATCH_DB"

mongo_eval() {
  local js="$1"
  if [ "$TOOL_MODE" = "local" ]; then
    mongosh "$ADMIN_URI" --quiet --eval "$js"
  else
    compose exec -T mongo mongosh "$IN_CONTAINER_ADMIN_URI" --quiet --eval "$js"
  fi
}

DROP_ON_EXIT=0
scratch_dropped=0
drop_scratch() {
  if [ "$DROP_ON_EXIT" -eq 1 ] && [ "$KEEP" -ne 1 ] && [ "$scratch_dropped" -eq 0 ]; then
    scratch_dropped=1
    if mongo_eval "db.getSiblingDB('${SCRATCH_DB}').dropDatabase(); quit(0);" >/dev/null 2>&1; then
      printf '%s: dropped scratch database %s\n' "$SCRIPT_NAME" "$SCRATCH_DB"
    else
      printf '%s: warning: could not drop scratch database %s\n' "$SCRIPT_NAME" "$SCRATCH_DB" >&2
    fi
  fi
}
trap drop_scratch EXIT

# ---------------------------------------------------------------------------
# Restore into the scratch database
# ---------------------------------------------------------------------------
RESTORE_ARGS=("--gzip" "--drop" "--nsFrom=${SOURCE_DB}.*" "--nsTo=${SCRATCH_DB}.*")

if [ "$TOOL_MODE" = "local" ]; then
  "$MONGORESTORE_BIN" --uri="$ADMIN_URI" "${RESTORE_ARGS[@]}" --archive="$ARCHIVE_PATH" --quiet
else
  compose exec -T mongo mongorestore --uri="$IN_CONTAINER_ADMIN_URI" "${RESTORE_ARGS[@]}" --archive --quiet <"$ARCHIVE_PATH"
fi

DROP_ON_EXIT=1

# ---------------------------------------------------------------------------
# Count documents
# ---------------------------------------------------------------------------
export VERIFY_SCRATCH_DB="$SCRATCH_DB"
export VERIFY_COLLECTIONS
COUNT_JS="$(cat <<'JS'
const target = db.getSiblingDB(process.env.VERIFY_SCRATCH_DB);
const requested = (process.env.VERIFY_COLLECTIONS || '')
  .split(',')
  .map((entry) => entry.trim())
  .filter(Boolean);
const names = requested.length > 0 ? requested : target.getCollectionNames();

if (names.length === 0) {
  print('ERROR: the archive restored no collections into ' + process.env.VERIFY_SCRATCH_DB);
  quit(1);
}

let total = 0;
let failed = 0;
for (const name of names) {
  try {
    const count = target.getCollection(name).countDocuments({});
    total += count;
    print('COLLECTION ' + name + ' ' + count);
  } catch (error) {
    failed += 1;
    print('ERROR: could not count ' + name + ': ' + error.message);
  }
}
print('TOTAL ' + total);
if (failed > 0) {
  quit(1);
}
quit(0);
JS
)"

set +e
COUNT_OUTPUT="$(mongo_eval "$COUNT_JS" 2>&1)"
COUNT_STATUS=$?
set -e

printf '%s\n' "$COUNT_OUTPUT" | grep -E '^(COLLECTION|TOTAL|ERROR)' || true

if [ "$COUNT_STATUS" -ne 0 ]; then
  printf '%s: verification FAILED (restore or document count failed)\n' "$SCRIPT_NAME" >&2
  if [ "$KEEP" -eq 1 ]; then
    printf '%s: scratch database %s kept for inspection\n' "$SCRIPT_NAME" "$SCRATCH_DB" >&2
  fi
  exit 1
fi

TOTAL_DOCUMENTS="$(printf '%s\n' "$COUNT_OUTPUT" | awk '$1 == "TOTAL" { total = $2 } END { print (total == "" ? 0 : total) }')"
COLLECTION_COUNT="$(printf '%s\n' "$COUNT_OUTPUT" | grep -c '^COLLECTION ' || true)"

if [ "${TOTAL_DOCUMENTS:-0}" -eq 0 ]; then
  printf '%s: verification FAILED: the archive restored %s collection(s) but no documents\n' \
    "$SCRIPT_NAME" "$COLLECTION_COUNT" >&2
  exit 1
fi

printf '%s: verification PASSED: %s collection(s), %s document(s) restored\n' \
  "$SCRIPT_NAME" "$COLLECTION_COUNT" "$TOTAL_DOCUMENTS"
