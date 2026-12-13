#!/bin/sh

set -eu

ENTRYPOINT_NAME="ams-entrypoint"

load_secret() {
  var="$1"
  eval "file=\${${var}_FILE:-}"
  [ -n "$file" ] || return 0

  if [ ! -f "$file" ]; then
    printf '%s: %s_FILE points at %s, which does not exist\n' "$ENTRYPOINT_NAME" "$var" "$file" >&2
    exit 1
  fi

  eval "current=\${$var:-}"
  if [ -n "$current" ]; then
    printf '%s: both %s and %s_FILE are set; keeping the environment value\n' \
      "$ENTRYPOINT_NAME" "$var" "$var" >&2
    unset "${var}_FILE"
    return 0
  fi

  value="$(cat "$file")"
  export "$var=$value"
  unset "${var}_FILE"
}

for name in \
  SESSION_SECRET \
  MONGODB_URI \
  MONGODB_ADMIN_URI \
  REDIS_URL \
  REDIS_PASSWORD \
  REDIS_USERNAME \
  CORS_ORIGINS \
  API_ORIGIN \
  MONGO_INITDB_ROOT_USERNAME \
  MONGO_INITDB_ROOT_PASSWORD
do
  load_secret "$name"
done

if [ -n "${AMS_SECRET_VARS:-}" ]; then
  # shellcheck disable=SC2086 # intentional word splitting: AMS_SECRET_VARS is a list
  for name in ${AMS_SECRET_VARS}; do
    load_secret "$name"
  done
fi

if [ "$#" -eq 0 ]; then
  printf '%s: no command given\n' "$ENTRYPOINT_NAME" >&2
  exit 2
fi

exec "$@"
