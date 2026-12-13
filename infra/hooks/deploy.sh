#!/bin/sh
set -eu
: "${DEPLOY_TARGET:=docker}"
: "${RUN_DEPLOY:=0}"
if [ "$RUN_DEPLOY" != "1" ]; then
  printf 'deploy: dry-run only; no external runtime changed\n'
  exit 0
fi
case "$DEPLOY_TARGET" in
  docker) docker compose -f infra/docker/docker-compose.prod.yml up -d --build ;;
  cloudflare) RUN_CLOUDFLARE_DEPLOY=1 node tools/cloudflare-validate.mjs && npx --yes wrangler deploy ;;
  cloudflare-dev) RUN_CLOUDFLARE_DEPLOY=1 node tools/cloudflare-validate.mjs && npx --yes wrangler deploy -c infra/cloudflare/wrangler.sandbox.toml ;;
  aws) terraform -chdir=infra/aws apply -auto-approve ;;
  digitalocean) doctl apps update --spec infra/digitalocean/app.yaml ;;
  selfhosted) docker compose -f infra/selfhosted/docker-compose.yml up -d --build ;;
  gcp) RUN_GCP_DEPLOY=1 sh infra/hooks/gcp.sh ;;
  composio) node tools/composio-sync.mjs ;;
  *) printf 'unsupported deployment target: %s\n' "$DEPLOY_TARGET" >&2; exit 1 ;;
esac
