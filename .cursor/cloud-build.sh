#!/usr/bin/env bash
set -euo pipefail

DRIVER_SPEC="${SPINE_BUILDX_DRIVER_SPEC:-spineinnovtech/spinebuild}"
BUILDER_NAME="${SPINE_BUILDX_BUILDER:-cloud-spineinnovtech-spinebuild}"
IMAGE_TAG="${SPINE_IMAGE_TAG:-spineinnovtech/spineworkspace:cursor-dev}"

if ! command -v docker >/dev/null 2>&1; then
  echo "Docker CLI with Buildx is required." >&2
  exit 1
fi

if ! docker buildx inspect "$BUILDER_NAME" >/dev/null 2>&1; then
  docker buildx create --driver cloud "$DRIVER_SPEC"
fi

OUTPUT_ARGS=()
if [[ "${SPINE_BUILDX_PUSH:-0}" == "1" ]]; then
  OUTPUT_ARGS+=(--push)
fi

docker buildx build \
  --builder "$BUILDER_NAME" \
  --file .cursor/Dockerfile \
  --tag "$IMAGE_TAG" \
  "${OUTPUT_ARGS[@]}" \
  .

printf '%s\n' "Cloud image build completed for $IMAGE_TAG. No container was started and no production state was changed."
