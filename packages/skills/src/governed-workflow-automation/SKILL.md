---
name: governed-workflow-automation
description: >
  Event- and schedule-driven workflow orchestration across Webhooks, Hooks,
  Schedules, Workflows, and Automations with work_id and Govern to Hermes routing.
license: Apache-2.0
metadata:
  author: spineworkspace
  version: "1.0.0"
  pack: core
---

# Governed Workflow Automation Skill

Defines durable, auditable workflow execution anchored to `work_id` across
webhook triggers, schedules, and agent proposals.

## Execution Invariants

1. **Durable coordination via `work_id`:** Every cross-actor workflow carries an explicit `work_id` and correlation trace.
2. **Govern → Hermes chain:** Capability → Governance → Hermes → Provider/Host → Outcome Event → Observation → Independent Readback → Canonical Context Update → Projection Refresh.
3. **Single-owner queues and schedules:** Never allow legacy and canonical workers to consume the same queue or own the same cron trigger simultaneously.
4. **Approval mandatory for consequential mutations:** Proposals freeze with deterministic `planHash` and remain `not_dispatched` until explicit human approval.

## Key Artifacts

- `services/workflow/`
- `services/hermes/`
- `services/govern/`
- `services/execution/`
