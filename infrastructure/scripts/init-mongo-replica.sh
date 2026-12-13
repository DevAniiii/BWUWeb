#!/usr/bin/env bash
set -euo pipefail

SCRIPT_NAME="${0##*/}"
SCRIPT_DIR="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
REPO_ROOT="$(cd -- "$SCRIPT_DIR/../.." && pwd)"

MONGODB_URI="${MONGODB_URI:-}"
MONGODB_ADMIN_URI="${MONGODB_ADMIN_URI:-}"
MONGO_INITDB_ROOT_USERNAME="${MONGO_INITDB_ROOT_USERNAME:-}"
MONGO_INITDB_ROOT_PASSWORD="${MONGO_INITDB_ROOT_PASSWORD:-}"
MONGO_APP_USERNAME="${MONGO_APP_USERNAME:-}"
MONGO_APP_PASSWORD="${MONGO_APP_PASSWORD:-}"
MONGO_APP_DATABASE="${MONGO_APP_DATABASE:-}"
MONGO_REPLICA_SET="${MONGO_REPLICA_SET:-rs0}"
MONGO_REPLICA_MEMBER_HOST="${MONGO_REPLICA_MEMBER_HOST:-}"
MONGO_INIT_TIMEOUT_SECONDS="${MONGO_INIT_TIMEOUT_SECONDS:-60}"

usage() {
  cat <<'EOF'
init-mongo-replica.sh — initialise a single-node MongoDB replica set and create
the application user. Idempotent; safe to re-run.

Usage:
  init-mongo-replica.sh [--help]

Environment:
  MONGODB_URI                 Application connection string (host, port,
                              database and credentials are derived from it).
  MONGODB_ADMIN_URI           Privileged connection string (default: built from
                              MONGO_INITDB_ROOT_USERNAME/PASSWORD).
  MONGO_INITDB_ROOT_USERNAME  Root user for the privileged connection.
  MONGO_INITDB_ROOT_PASSWORD  Root password for the privileged connection.
  MONGO_APP_USERNAME          Application user name (default: from MONGODB_URI).
  MONGO_APP_PASSWORD          Application password (default: from MONGODB_URI).
  MONGO_APP_DATABASE          Application database (default: from MONGODB_URI).
  MONGO_REPLICA_SET           Replica set name (default: rs0).
  MONGO_REPLICA_MEMBER_HOST   Advertised member host:port (default: admin URI host).
  MONGO_INIT_TIMEOUT_SECONDS  Seconds to wait for a PRIMARY (default: 60).

The application user is granted readWrite and dbAdmin on the application
database, which is what seed scripts and `pnpm db:indexes` need. Credentials are
never echoed; only the user name and database are printed.

Exit status: 0 success, 1 configuration or MongoDB failure, 2 usage error.
EOF
}

if [ "${1:-}" = "-h" ] || [ "${1:-}" = "--help" ]; then
  usage
  exit 0
fi

if [ "$#" -gt 0 ]; then
  printf '%s: unexpected argument: %s (try --help)\n' "$SCRIPT_NAME" "$1" >&2
  exit 2
fi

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

load_env_file "$REPO_ROOT/.env"
load_env_file "$REPO_ROOT/infrastructure/docker/.env"

MONGODB_URI="${MONGODB_URI:-}"
MONGODB_ADMIN_URI="${MONGODB_ADMIN_URI:-}"
MONGO_INITDB_ROOT_USERNAME="${MONGO_INITDB_ROOT_USERNAME:-}"
MONGO_INITDB_ROOT_PASSWORD="${MONGO_INITDB_ROOT_PASSWORD:-}"
MONGO_APP_USERNAME="${MONGO_APP_USERNAME:-}"
MONGO_APP_PASSWORD="${MONGO_APP_PASSWORD:-}"
MONGO_APP_DATABASE="${MONGO_APP_DATABASE:-}"
MONGO_REPLICA_SET="${MONGO_REPLICA_SET:-rs0}"
MONGO_REPLICA_MEMBER_HOST="${MONGO_REPLICA_MEMBER_HOST:-}"
MONGO_INIT_TIMEOUT_SECONDS="${MONGO_INIT_TIMEOUT_SECONDS:-60}"

command -v mongosh >/dev/null 2>&1 ||
  die "mongosh is required; run this inside the mongo container (e.g. 'docker compose exec mongo bash /init-mongo-replica.sh') or install the MongoDB shell"

case "$MONGO_INIT_TIMEOUT_SECONDS" in
  '' | *[!0-9]*) fail_usage "MONGO_INIT_TIMEOUT_SECONDS must be a positive integer" ;;
esac
[ "$MONGO_INIT_TIMEOUT_SECONDS" -gt 0 ] ||
  fail_usage "MONGO_INIT_TIMEOUT_SECONDS must be greater than zero"

if [ -z "$MONGO_REPLICA_SET" ]; then
  fail_usage "MONGO_REPLICA_SET must not be empty"
fi

URI_SCHEME=""
URI_CREDENTIALS=""
URI_HOST_PORT=""
URI_DATABASE=""
URI_QUERY=""

parse_uri() {
  local uri="$1"
  if [[ ! "$uri" =~ ^(mongodb(\+srv)?)://(([^@/?#]+)@)?([^/?#]+)(/([^?#]*))?(\?(.*))?$ ]]; then
    die "could not parse the connection string; expected mongodb://[user:pass@]host:port[/db][?options]"
  fi
  URI_SCHEME="${BASH_REMATCH[1]}"
  URI_CREDENTIALS="${BASH_REMATCH[4]}"
  URI_HOST_PORT="${BASH_REMATCH[5]}"
  URI_DATABASE="${BASH_REMATCH[7]}"
  URI_QUERY="${BASH_REMATCH[9]}"
}

uri_username() {
  local credentials="$1"
  printf '%s' "${credentials%%:*}"
}

uri_password() {
  local credentials="$1"
  case "$credentials" in
    *:*) printf '%s' "${credentials#*:}" ;;
    *) printf '%s' "" ;;
  esac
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

if [ -n "$MONGODB_URI" ]; then
  parse_uri "$MONGODB_URI"
  APP_URI_HOST_PORT="$URI_HOST_PORT"
  APP_URI_DATABASE="$URI_DATABASE"
  APP_URI_USERNAME="$(uri_username "$URI_CREDENTIALS")"
  APP_URI_PASSWORD="$(uri_password "$URI_CREDENTIALS")"
else
  APP_URI_HOST_PORT=""
  APP_URI_DATABASE=""
  APP_URI_USERNAME=""
  APP_URI_PASSWORD=""
fi

if [ -n "$MONGODB_ADMIN_URI" ]; then
  parse_uri "$MONGODB_ADMIN_URI"
  ADMIN_URI="$MONGODB_ADMIN_URI"
fi

if [ -z "${ADMIN_URI:-}" ]; then
  [ -n "$APP_URI_HOST_PORT" ] ||
    die "set MONGODB_URI (or MONGODB_ADMIN_URI) so the host and port are known"
  if [ -n "$MONGO_INITDB_ROOT_USERNAME" ] && [ -n "$MONGO_INITDB_ROOT_PASSWORD" ]; then
    ADMIN_URI="mongodb://$(percent_encode "$MONGO_INITDB_ROOT_USERNAME"):$(percent_encode "$MONGO_INITDB_ROOT_PASSWORD")@${APP_URI_HOST_PORT}/admin?authSource=admin&directConnection=true"
  else
    ADMIN_URI="mongodb://${APP_URI_HOST_PORT}/admin?directConnection=true"
  fi
fi

MONGO_APP_USERNAME="${MONGO_APP_USERNAME:-${APP_URI_USERNAME:-ams}}"
MONGO_APP_PASSWORD="${MONGO_APP_PASSWORD:-$APP_URI_PASSWORD}"
MONGO_APP_DATABASE="${MONGO_APP_DATABASE:-${APP_URI_DATABASE:-bwu_ams}}"
MONGO_REPLICA_MEMBER_HOST="${MONGO_REPLICA_MEMBER_HOST:-${APP_URI_HOST_PORT:-${URI_HOST_PORT:-}}}"

[ -n "$MONGO_APP_PASSWORD" ] ||
  die "no application password: set MONGO_APP_PASSWORD or include one in MONGODB_URI"
[ -n "$MONGO_APP_DATABASE" ] ||
  fail_usage "MONGO_APP_DATABASE must not be empty"
[ -n "$MONGO_REPLICA_MEMBER_HOST" ] ||
  fail_usage "MONGO_REPLICA_MEMBER_HOST must not be empty"

for identifier in "$MONGO_APP_DATABASE" "$MONGO_APP_USERNAME" "$MONGO_REPLICA_SET" "$MONGO_REPLICA_MEMBER_HOST"; do
  case "$identifier" in
    *[!A-Za-z0-9_.:-]*)
      die "identifier '$identifier' contains characters outside [A-Za-z0-9_.:-]"
      ;;
  esac
done

printf '%s: replica set=%s member=%s database=%s user=%s\n' \
  "$SCRIPT_NAME" "$MONGO_REPLICA_SET" "$MONGO_REPLICA_MEMBER_HOST" \
  "$MONGO_APP_DATABASE" "$MONGO_APP_USERNAME"

export MONGO_REPLICA_SET MONGO_REPLICA_MEMBER_HOST MONGO_APP_USERNAME
export MONGO_APP_PASSWORD MONGO_APP_DATABASE MONGO_INIT_TIMEOUT_SECONDS

read -r -d '' INIT_SCRIPT <<'JS' || true
if (typeof process === 'undefined' || !process.env) {
  print('ERROR: this mongosh build does not expose process.env');
  quit(2);
}

const rs = process.env.MONGO_REPLICA_SET;
const member = process.env.MONGO_REPLICA_MEMBER_HOST;
const appUser = process.env.MONGO_APP_USERNAME;
const appPassword = process.env.MONGO_APP_PASSWORD;
const appDb = process.env.MONGO_APP_DATABASE;
const timeoutMs = Number(process.env.MONGO_INIT_TIMEOUT_SECONDS) * 1000;

let status = null;
try {
  status = db.adminCommand({ replSetGetStatus: 1 });
} catch (error) {
  status = null;
}

if (status && status.ok === 1) {
  if (status.set !== rs) {
    print('ERROR: this deployment already belongs to replica set "' + status.set +
          '", not "' + rs + '"');
    quit(1);
  }
  print('replica set ' + rs + ' is already initialised');
} else {
  print('initialising replica set ' + rs + ' with member ' + member);
  const initiated = db.adminCommand({
    replSetInitiate: { _id: rs, members: [{ _id: 0, host: member, priority: 1 }] },
  });
  if (!initiated.ok) {
    print('ERROR: replSetInitiate failed: ' + JSON.stringify(initiated));
    quit(1);
  }
}

const deadline = Date.now() + timeoutMs;
let primary = false;
while (Date.now() < deadline) {
  try {
    if (db.hello().isWritablePrimary) {
      primary = true;
      break;
    }
  } catch (error) {
  }
  sleep(1000);
}

if (!primary) {
  print('ERROR: no PRIMARY after ' + (timeoutMs / 1000) + 's');
  quit(1);
}
print('replica set ' + rs + ' has a PRIMARY');

const admin = db.getSiblingDB('admin');
const roles = [
  { role: 'readWrite', db: appDb },
  { role: 'dbAdmin', db: appDb },
];
const knownUser = (admin.getUsers().users || []).some((entry) => entry.user === appUser);

if (knownUser) {
  admin.updateUser(appUser, { pwd: appPassword, roles: roles });
  print('updated application user ' + appUser + ' on ' + appDb);
} else {
  admin.createUser({ user: appUser, pwd: appPassword, roles: roles });
  print('created application user ' + appUser + ' on ' + appDb);
}

print('initialisation complete');
quit(0);
JS

mongosh "$ADMIN_URI" --quiet --eval "$INIT_SCRIPT"
