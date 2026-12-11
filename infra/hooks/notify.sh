#!/bin/sh
set -eu
: "${DEPLOY_NOTIFY_WEBHOOK:=}"
if [ -z "$DEPLOY_NOTIFY_WEBHOOK" ]; then
  printf 'notify: no notification webhook configured; no external notification sent\n'
  exit 0
fi
printf 'notify: notification target configured; dispatch requires explicit approval\n'
if [ "${DEPLOY_NOTIFY_APPROVED:-0}" = "1" ]; then
  curl -fsS -X POST -H 'content-type: application/json' -d '{"state":"deployment_readback_observed"}' "$DEPLOY_NOTIFY_WEBHOOK" >/dev/null
fi
