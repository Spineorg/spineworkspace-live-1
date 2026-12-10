#!/bin/sh
set -eu
printf 'build: installing and building all workspace applications and services\n'
npx --yes pnpm@9.15.9 install --ignore-scripts
npx --yes pnpm@9.15.9 build
