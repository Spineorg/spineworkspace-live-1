#!/bin/sh
set -eu
: "${PROVIDER_READBACK_URL:=}"
if [ -z "$PROVIDER_READBACK_URL" ]; then
  printf 'readback: independent provider readback not configured; reconciliation not claimed\n'
  exit 0
fi
curl -fsS "$PROVIDER_READBACK_URL" >/dev/null
printf 'readback: independent provider responded; reconcile candidate recorded\n'
