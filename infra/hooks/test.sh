#!/bin/sh
set -eu
printf 'test: running contract and runtime tests\n'
node --test tests/contracts.test.mjs
node --test tests/deployment.test.mjs
npx --yes pnpm@9.15.9 test
