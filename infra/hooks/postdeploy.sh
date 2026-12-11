#!/bin/sh
set -eu
: "${DEPLOY_TARGET:=docker}"
printf 'postdeploy: validating runtime profile and app/service registries\n'
node tools/deploy.mjs --check
printf 'postdeploy: deployment remains declared until independent readback\n'
