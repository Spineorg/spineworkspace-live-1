#!/bin/sh
set -eu
: "${GATEWAY_HEALTH_URL:=}"
: "${AUTH_HEALTH_URL:=}"
if [ -z "$GATEWAY_HEALTH_URL" ] || [ -z "$AUTH_HEALTH_URL" ]; then
  printf 'verify: health URLs not configured; state=not_observed\n'
  exit 0
fi
printf 'verify: probing independent health endpoints\n'
curl -fsS "$GATEWAY_HEALTH_URL" >/dev/null
curl -fsS "$AUTH_HEALTH_URL" >/dev/null
printf 'verify: health endpoints responded; observation recorded\n'
