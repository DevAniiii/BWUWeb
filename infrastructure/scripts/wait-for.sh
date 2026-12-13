#!/usr/bin/env bash
#
# wait-for.sh — block until one or more TCP endpoints accept connections.
#
# Used by the Compose entrypoints so a container does not begin work before the
# services it depends on are actually accepting connections. Docker's
# `depends_on: condition: service_healthy` covers this for the compose stack;
# this helper exists for entrypoint overrides, local scripts and any environment
# where only a plain TCP readiness signal is available.
#
# Usage:
#   wait-for.sh [options] HOST:PORT [HOST:PORT ...] [-- COMMAND [ARG ...]]
#
# Options:
#   -t, --timeout SECONDS   Give up after SECONDS (default: 60, or
#                           WAIT_FOR_TIMEOUT_SECONDS when set).
#   -i, --interval SECONDS  Delay between probes (default: 1, or
#                           WAIT_FOR_INTERVAL_SECONDS when set).
#   -q, --quiet             Do not print progress; failures still print.
#   -h, --help              Show this help and exit.
#
# Exit status:
#   0  every target became reachable (COMMAND, when given, replaces this process)
#   1  the timeout elapsed before every target was reachable
#   2  usage error
#
# Examples:
#   wait-for.sh mongo:27017 redis:6379
#   wait-for.sh --timeout 120 mongo:27017 -- node dist/main.js
#
set -euo pipefail

SCRIPT_NAME="${0##*/}"

TIMEOUT_SECONDS="${WAIT_FOR_TIMEOUT_SECONDS:-60}"
INTERVAL_SECONDS="${WAIT_FOR_INTERVAL_SECONDS:-1}"
VERBOSE=1

TARGETS=()
COMMAND=()

usage() {
  cat <<'EOF'
wait-for.sh — wait for TCP endpoints to accept connections.

Usage:
  wait-for.sh [options] HOST:PORT [HOST:PORT ...] [-- COMMAND [ARG ...]]

Options:
  -t, --timeout SECONDS   Give up after SECONDS (default: 60, env
                          WAIT_FOR_TIMEOUT_SECONDS).
  -i, --interval SECONDS  Delay between probes (default: 1, env
                          WAIT_FOR_INTERVAL_SECONDS).
  -q, --quiet             Suppress progress output; failures are still printed.
  -h, --help              Show this help and exit.

If COMMAND is given it is exec'd (replacing this process, so signals such as
SIGTERM reach it) once every target is reachable. Otherwise the script exits 0.

Exit status: 0 ready, 1 timed out, 2 usage error.

Examples:
  wait-for.sh mongo:27017 redis:6379
  wait-for.sh --timeout 120 mongo:27017 -- node dist/main.js
EOF
}

die() {
  printf '%s: %s\n' "$SCRIPT_NAME" "$*" >&2
  exit 2
}

note() {
  if [ "$VERBOSE" -eq 1 ]; then
    printf '%s: %s\n' "$SCRIPT_NAME" "$*" >&2
  fi
}

require_positive_integer() {
  local name="$1" value="$2"
  case "$value" in
    '' | *[!0-9]*) die "$name must be a positive integer (got '$value')" ;;
  esac
  [ "$value" -gt 0 ] || die "$name must be greater than zero (got '$value')"
}

# tcp_ready HOST:PORT — succeeds when a TCP connection can be opened.
tcp_ready() {
  local target="$1" host port
  host="${target%:*}"
  port="${target##*:}"
  [ -n "$host" ] && [ -n "$port" ] || return 1
  case "$port" in
    '' | *[!0-9]*) return 1 ;;
  esac
  # The connection is opened in a subshell, so the file descriptor is released
  # as soon as the probe finishes.
  if (exec 3<>"/dev/tcp/${host}/${port}") 2>/dev/null; then
    return 0
  fi
  return 1
}

while [ "$#" -gt 0 ]; do
  case "$1" in
    -h | --help)
      usage
      exit 0
      ;;
    -q | --quiet)
      VERBOSE=0
      shift
      ;;
    -t | --timeout)
      [ "$#" -ge 2 ] || die "--timeout requires a value"
      TIMEOUT_SECONDS="$2"
      shift 2
      ;;
    --timeout=*)
      TIMEOUT_SECONDS="${1#*=}"
      shift
      ;;
    -i | --interval)
      [ "$#" -ge 2 ] || die "--interval requires a value"
      INTERVAL_SECONDS="$2"
      shift 2
      ;;
    --interval=*)
      INTERVAL_SECONDS="${1#*=}"
      shift
      ;;
    --)
      shift
      COMMAND=("$@")
      break
      ;;
    -*)
      die "unknown option: $1 (try --help)"
      ;;
    *)
      TARGETS+=("$1")
      shift
      ;;
  esac
done

[ "${#TARGETS[@]}" -gt 0 ] || die "no targets given (try --help)"
require_positive_integer "--timeout" "$TIMEOUT_SECONDS"
require_positive_integer "--interval" "$INTERVAL_SECONDS"

for target in "${TARGETS[@]}"; do
  case "$target" in
    *:*) ;;
    *) die "target '$target' must be in HOST:PORT form" ;;
  esac
done

deadline=$((SECONDS + TIMEOUT_SECONDS))
pending=()

while :; do
  pending=()
  for target in "${TARGETS[@]}"; do
    if ! tcp_ready "$target"; then
      pending+=("$target")
    fi
  done

  if [ "${#pending[@]}" -eq 0 ]; then
    break
  fi

  if [ "$SECONDS" -ge "$deadline" ]; then
    printf '%s: timed out after %ss waiting for: %s\n' \
      "$SCRIPT_NAME" "$TIMEOUT_SECONDS" "${pending[*]}" >&2
    exit 1
  fi

  note "waiting for ${pending[*]}"
  sleep "$INTERVAL_SECONDS"
done

if [ "${#COMMAND[@]}" -gt 0 ]; then
  note "${TARGETS[*]} reachable; executing: ${COMMAND[*]}"
  exec "${COMMAND[@]}"
fi

note "${TARGETS[*]} reachable"
