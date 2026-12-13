#!/bin/sh
#
# ams-entrypoint — resolve "<VAR>_FILE" secrets into their environment variable,
# then exec the image's command.
#
# Docker secrets (Compose `secrets:`, Swarm secrets, Kubernetes CSI volumes) are
# files, not environment variables. The applications read environment variables
# only, so the translation happens once, here, instead of being duplicated in
# every process.
#
# Behaviour:
#   * `<VAR>_FILE` is only read when `<VAR>` is empty; when both are set the
#     environment wins and a warning is printed.
#   * A missing file is fatal: silently starting without a secret would be worse
#     than refusing to start.
#   * Variables handled by default: SESSION_SECRET, MONGODB_URI,
#     MONGODB_ADMIN_URI, REDIS_URL, REDIS_PASSWORD, REDIS_USERNAME,
#     CORS_ORIGINS, API_ORIGIN, MONGO_INITDB_ROOT_USERNAME,
#     MONGO_INITDB_ROOT_PASSWORD. Additional names can be listed in
#     AMS_SECRET_VARS (space separated).
#
# Written for POSIX sh (dash and busybox ash both run it) so the same file works
# in the Debian- and Alpine-based images.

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
