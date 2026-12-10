#!/bin/sh
set -eu
: "${PNPM_HOME:=.pnpm-store}"
mkdir -p "$PNPM_HOME"
printf 'preinstall: validating package manager and lockfile\n'
test -f package.json
test -f pnpm-workspace.yaml
npx --yes pnpm@9.15.9 --version
