#!/bin/sh
set -eu
: "${DEPLOY_CORRELATION_ID:=spine-deploy-preview}"
printf 'audit: writing deployment correlation evidence without secret values\n'
node tools/deploy.mjs --check
printf 'audit: correlation=%s\n' "$DEPLOY_CORRELATION_ID"
