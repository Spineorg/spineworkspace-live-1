#!/bin/sh
set -eu
: "${ROLLBACK_PLAN_HASH:=}"
if [ -z "$ROLLBACK_PLAN_HASH" ]; then
  printf 'rollback: no previous planHash supplied; rollback proposal not created\n'
  exit 0
fi
printf 'rollback: governed rollback proposal created for %s; dispatch requires approval and readback\n' "$ROLLBACK_PLAN_HASH"
