#!/usr/bin/env bash
# Build the Cursor/Kimi agent image on Docker Build Cloud instead of the local machine.
# Creates the cloud builder only when it is missing. Nothing is pushed unless
# SPINE_BUILDX_PUSH=1 is set after registry authorization and an explicit publication decision.
set -euo pipefail

DRIVER_SPEC="${SPINE_BUILDX_DRIVER_SPEC:-spineinnovtech/spinebuild}"
BUILDER_NAME="${SPINE_BUILDX_BUILDER:-cloud-spineinnovtech-spinebuild}"
IMAGE_TAG="${SPINE_BUILDX_IMAGE:-spineworkspace-cursor-agent:development}"
PUSH="${SPINE_BUILDX_PUSH:-0}"

cd "$(dirname "$0")/.."

if ! docker buildx inspect "$BUILDER_NAME" >/dev/null 2>&1; then
  docker buildx create --driver cloud "$DRIVER_SPEC"
fi

args=(--builder "$BUILDER_NAME" --file .cursor/Dockerfile --tag "$IMAGE_TAG")
if [ "$PUSH" = "1" ]; then
  args+=(--push)
fi

docker buildx build "${args[@]}" .
