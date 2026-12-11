#!/bin/sh
set -eu
printf 'evidence: generating release manifests and SBOM\n'
node tools/release.mjs
node tools/sbom.mjs
node tools/release.mjs --check
