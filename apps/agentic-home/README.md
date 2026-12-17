# Agentic Home

The Agentic AI Workspace (`ai.spineworkspace.com`, ADR-2026-11-26-05). This is where Twin works alongside domain
agents, orchestration agents and platform agents, on Spine's governed business context. Twin is one role-aware
capability, not a separate implementation per domain.

## State

The application is established before any surface moves here. Its only page says that it is not open yet and links
to the Workbench Twin home. It shows no workspace data and claims no connection.

It has no One Auth session, no route and no deployer yet.

## What moves here

Each surface moves with history, and only after Agentic Home has a One Auth session through the existing Gateway:

| Surface                                    | Comes from                                                                                    |
| ------------------------------------------ | --------------------------------------------------------------------------------------------- |
| Twin home, conversations                   | `apps/web/app/workspace/twin`, `apps/web/components/projections/twin-projection-surface.tsx`  |
| Twin panels and tabs                       | `apps/web/components/workbench/twin/*`, `apps/web/components/cognitive-twin-chat.tsx`         |
| Agents, executions                         | `apps/web/lib/agents/*` and the agent API routes in `apps/web/app/api`                        |
| Models, tools, skills, workflows           | Read through the Gateway from `services/intelligence`, `services/mcp-pool`, `packages/skills` |
| Memory: organization, personal and agentic | `services/continuity`, `services/knowledge`, `packages/hermes-spine-memory`                   |
| Plans, evidence, traces                    | `services/govern`, `services/hermes`, `services/telemetry`                                    |

Planned source folders, created when their code arrives:

- `src/shell`, `src/home`, `src/chats`, `src/conversations`, `src/twin`;
- `src/agents`, `src/models`, `src/plugins`, `src/tools`, `src/skills`, `src/workflows`;
- `src/memory/{organization,personal,agentic}`, `src/knowledge`;
- `src/plans`, `src/evidence`, `src/executions`, `src/traces`, `src/settings`.

## Rules

- Agentic Home is an experience layer: no backend, no credentials and no parallel authentication.
- It never imports another application.
- Agents act only through governed context and execution.
