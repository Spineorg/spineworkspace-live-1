---
name: spineworkspace-runtime-migration
description: "Consolidate, rename, deploy, or retire Spine services and infrastructure with single-owner queues, preserved state, and live verification."
---

# Spine Workspace Runtime Migration

Use this runbook for service consolidation, Cloudflare or Google Cloud workload movement, container migration, queue/cron changes, and retirement. Source presence, image build, and deployment are different evidence states.

## Migration invariants

1. Never bulk-replace live D1, KV, R2, Durable Object, queue, secret, tenant, or workspace identifiers.
2. A queue or cron trigger must never have two active owners during cutover.
3. Do not delete or repoint state before independent counts, checksums, and rollback evidence exist.
4. Do not register a capability without confirmed authorization and current health. Discovery is not eligibility.
5. Keep Cloudflare edge/control and Google Cloud execution roles separate from product identity and canonical business truth.
6. Do not claim deployment from a manifest, Terraform plan, image push, preview version, or health fixture.

## Controlled workflow

1. Inventory services, runners, routes, bindings, schedules, queues, resources, and owning deployments.
2. Classify stateless services, ingress boundaries, stateful resources, and workload runners.
3. Map upstream callers, downstream bindings, and every shared event owner.
4. Freeze a migration plan with an explicit rollback target. Move leaf dependencies before ingress and keep data migration separate.
5. Build and verify the canonical replacement locally, including non-root startup, health, failure behavior, and authorization denial.
6. Bind existing resources through reviewed references. Keep credentials out of source and URLs.
7. Prove direct health and synthetic behavior without presenting that as production acceptance.
8. Repoint callers only after the replacement and its authorization path are independently observed.
9. Cut over queues and schedules in this order: disable old owner → enable new owner → send one proof event → verify one execution → observe.
10. Drain the old deployment, verify zero inbound dependencies, then retire it through a separately approved action.
11. Update Service Management inventory, deployment ownership, release evidence, and the rollback record.

## Completion evidence

Require independent health/readiness, caller-path verification, exactly one queue/cron owner, state readback, rollback readiness, and current deployment evidence. If any item is unobserved, report the migration as incomplete and name the remaining gate.
