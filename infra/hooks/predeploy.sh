#!/bin/sh
set -eu
: "${DEPLOY_TARGET:=docker}"
case "$DEPLOY_TARGET" in
  docker|cloudflare|cloudflare-dev|aws|digitalocean|selfhosted|composio) printf 'predeploy: target accepted: %s\n' "$DEPLOY_TARGET" ;;
  *) printf 'unsupported deployment target: %s\n' "$DEPLOY_TARGET" >&2; exit 1 ;;
esac
printf 'predeploy: checking deployment contract and secret references\n'
test -f infra/docker/docker-compose.prod.yml
test -f infra/cloudflare/wrangler.toml
test -f infra/cloudflare/wrangler.sandbox.toml
test -f infra/digitalocean/app.yaml
test -f infra/composio/runtime.json
