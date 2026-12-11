#!/usr/bin/env bash
# Check out the public NirmalPrinceJ/spine-marketplace catalog at the revision pinned in
# apps/platform/contracts/marketplace-bindings/index.json, for apps/platform/scripts/compile-bindings.mjs.
# Usage: bash tools/checkout-marketplace.sh [target]   (default: ../../spine-marketplace, the compiler's default)
set -euo pipefail
cd "$(dirname "$0")/.."

target="${1:-${SPINE_MARKETPLACE_ROOT:-../../spine-marketplace}}"
rev=$(node -p "require('./apps/platform/contracts/marketplace-bindings/index.json').source.revision")

if [ ! -d "$target/.git" ]; then
  git clone --quiet https://github.com/NirmalPrinceJ/spine-marketplace.git "$target"
fi
git -C "$target" cat-file -e "$rev^{commit}" 2>/dev/null || git -C "$target" fetch --quiet origin
git -C "$target" checkout --quiet "$rev"
echo "spine-marketplace at $rev in $target"
