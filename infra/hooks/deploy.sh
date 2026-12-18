#!/bin/sh
set -eu
: "${DEPLOY_TARGET:=docker}"
: "${RUN_DEPLOY:=0}"
if [ "$RUN_DEPLOY" != "1" ]; then
  printf 'deploy: dry-run only; no external runtime changed\n'
  exit 0
fi
case "$DEPLOY_TARGET" in
  docker|selfhosted)
    file=infra/docker/docker-compose.prod.yml
    if [ "$DEPLOY_TARGET" = selfhosted ]; then file=infra/selfhosted/docker-compose.yml; fi
    set -- docker compose
    env_file=${SPINE_COMPOSE_ENV_FILE:-infra/docker/.env.production}
    if [ -f "$env_file" ] || [ -n "${SPINE_COMPOSE_ENV_FILE:-}" ]; then
      set -- "$@" --env-file "$env_file"
    fi
    set -- "$@" -f "$file"
    "$@" config --quiet
    "$@" up -d --build
    ;;
  cloudflare)
    : "${WORKER_CONFIG:?set WORKER_CONFIG to the Wrangler config of one Worker; see docs/WORKER_DEPLOYS.md}"
    set -- --config "$WORKER_CONFIG" --yes
    if [ -n "${WORKER_ENV:-}" ]; then set -- "$@" --env "$WORKER_ENV"; fi
    if [ "${WORKER_TOP_LEVEL:-0}" = 1 ]; then set -- "$@" --top-level; fi
    if [ -n "${DEPLOY_MESSAGE:-}" ]; then set -- "$@" --message "$DEPLOY_MESSAGE"; fi
    node tools/deploy-worker.mjs "$@"
    ;;
  aws) terraform -chdir=infra/aws apply -auto-approve ;;
  digitalocean) doctl apps update --spec infra/digitalocean/app.yaml ;;
  gcp) RUN_GCP_DEPLOY=1 sh infra/hooks/gcp.sh ;;
  composio) node tools/composio-sync.mjs ;;
  *) printf 'unsupported deployment target: %s\n' "$DEPLOY_TARGET" >&2; exit 1 ;;
esac
