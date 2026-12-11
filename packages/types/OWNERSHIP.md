# @spineworkspace/types — Ownership

## Purpose

Canonical TypeScript type definitions shared across all services and packages.

## Responsibilities

- Define Spine entity types, webhook types, common interfaces
- Provide type contracts for cross-service communication
- Export projection-layer types consumed by gateway and web

## Inputs

- Schema definitions from `spine-schema-generator`
- Service-specific type requirements

## Outputs

- `spine` — Spine entity types
- `webhooks` — Webhook payload types
- `common` — Shared utility types
- `projection-layers` — Projection request/response types

## Allowed Dependencies

- None (leaf package)

## Forbidden Dependencies

- No service imports
- No UI imports
- No provider SDK imports

## Public APIs

All exports are stable. Breaking changes require major version bump.
