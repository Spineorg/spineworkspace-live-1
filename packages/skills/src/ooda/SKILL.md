---
name: ooda
description: >
  Four-Button action grammar — Observe, Orient, Decide, Act.
  Silent within each sectional view. Not prominent UI chrome.
  Twin actions mapped via OODA + pipelines.
license: MIT
metadata:
  author: spineworkspace
  version: "1.0.0"
  pack: core
---

# OODA Skill

The Four-Button action grammar for SpineWorkspace. OODA is NOT visible as
prominent buttons on top of the UI. It is the internal action grammar for
Twin within each sectional view.

## When to Apply

Reference this skill when:

- Implementing Twin action flows
- Building sectional views that need contextual Twin behavior
- Wiring approval gates for governed execution
- Understanding how Twin surfaces silently within views

## The Four Actions

### Observe — Store in Spine

Capture truth. Write facts, decisions, risks, learnings to session memory.

```
Tool: store_in_spine
Input:  { fact: string, entity_id?: string, type: "fact"|"decision"|"risk"|"learning" }
Output: { stored: boolean, spine_id: string }
Governance: none (direct write to session memory)
UI: silent_in_view — not a prominent button
```

### Orient — Ask your Twin

Understand the work. Twin reads context and explains.

```
Tool: ask_twin
Input:  { question: string, context?: { entity_id?: string, view_id?: string } }
Output: TwinResponse
Governance: none (read-only reasoning)
UI: contextual_inline — Twin appears inline, scoped to clicked entity, closes on navigate
```

### Decide — Assign your Twin

Delegate intent. Twin creates a governed proposal.

```
Tool: assign_twin
Input:  { task: string, entity_id?: string, priority?: "low"|"medium"|"high" }
Output: Proposal (status: pending_review)
Governance: proposal_lifecycle — HITL approval required
UI: silent_in_view
```

### Act — Approve Twin's Action

Authorize execution. Requires approval token.

```
Tool: approve_action
Input:  { proposal_id: string, approval_token: string, decision: "approve"|"reject"|"modify" }
Output: ExecutionResult
Governance: approval_token_required — no execution without token
UI: inline_approval — appears when proposal surfaces
```

## Key Principles

1. **OODA is silent** — not visible as labeled buttons on top of the UI
2. **Each view has its own contextual Twin behavior** — Twin appears inline when there is material value
3. **Twin never acts without approval** — the Act button requires an approval token
4. **User remains in control** — Twin proposes, user approves
5. **Twin closes when user navigates away** — not a persistent sidebar

## Mapping to Pipeline

OODA maps to the frozen pipeline:

```
LOAD → NORMALIZE → STORE → THINK → APPROVE → ACT → REPEAT
                         ↑         ↑
                    Observe    Decide/Act
                    Orient
```

- **Observe** = STORE (capture to Spine)
- **Orient** = THINK (Twin reasons over context)
- **Decide** = APPROVE (governance gate)
- **Act** = ACT (execution with approval token)

## Per-View Twin Behavior

Each sectional view defines how Twin behaves:

| View                 | Twin Context                               |
| -------------------- | ------------------------------------------ |
| Home                 | Assembles daily brief, surfaces priorities |
| My Work              | Shows task context, proposes next actions  |
| Inbox                | Extracts action items, drafts replies      |
| Approvals            | Explains proposal evidence, confidence     |
| Entity 360           | Full entity context, relationship graph    |
| Department Workbench | Role-specific insights, KPIs               |

## Workbench Integration

The browser Workbench expresses only four human controls that map to OODA:

```
STORE_IN_SPINE     → store_in_spine tool
ASK_YOUR_TWIN      → ask_twin tool
ASSIGN_YOUR_TWIN   → assign_twin tool
APPROVE_TWINS_ACTION → approve_action tool
```

These are the 4 OODA tools in the 19-tool public MCP contract.

## References

- `services/iw-agent-runtime/src/twin-agent.ts` — Four Buttons implementation (lines 617-692)
- `services/mcp-connector/src/continuity-bridge.ts` — 4 canonical controls (lines 680-825)
- `docs/architecture/FOUR_BUTTONS.md` — frozen spec
- `docs/architecture/TWIN_BEHAVIOR.md` — silence law
