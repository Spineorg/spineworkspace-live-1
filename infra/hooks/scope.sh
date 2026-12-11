#!/bin/sh
set -eu
: "${RUNTIME_PROFILE:=development}"
case "$RUNTIME_PROFILE" in
  development|customer_zero|external) printf 'scope validated: %s\n' "$RUNTIME_PROFILE" ;;
  *) printf 'invalid runtime profile: %s\n' "$RUNTIME_PROFILE" >&2; exit 1 ;;
esac
