---
name: hermes-twin-runtime
description: >
  Teaches the SpineWorkspace Configuration Agent how to discover, verify, and
  configure Hermes Agent as the sole human-facing Twin runtime while preserving
  One Auth, Spine, governance, continuity, capability, and reconciliation boundaries.
license: MIT
metadata:
  author: spineworkspace
  version: "1.0.0"
  pack: core
---

# Hermes Twin Runtime

## Purpose

Hermes Agent is the initial runtime implementation of the SpineWorkspace **Twin**.

The product contract remains:

```text
Human ↔ Twin
```

Hermes is not exposed as a model/provider selector. Models, providers, MCP servers,
tools, skills, and delegated agents remain implementation details behind the Twin.

This skill is consumed by the **Configuration Agent** to learn Hermes' capability
surface, compare discovered runtime state with SpineWorkspace desired state, and
compile a readiness/profile result for Activation Hub.

## Capability inventory to discover

The Configuration Agent should normalize runtime evidence into these capability IDs.

| Capability | Hermes primitive | IW use |
|---|---|---|
| `twin.identity.soul` | SOUL identity file | Persistent Twin identity/tone |
| `twin.context.project` | project context files | IW doctrines, repo/workspace instructions |
| `continuity.sessions` | persistent session/message store | Historical interaction evidence |
| `continuity.session_search` | session search / FTS | Recall across prior work |
| `memory.persistent` | built-in persistent memory | Curated personal/Twin continuity cache |
| `skills.registry` | skills system | Reusable methods |
| `skills.auto_load` | configured skill auto-load | Deterministic IW core skill availability |
| `tools.toolsets` | toolset configuration | Minimal active tool surface |
| `agents.delegate` | subagent delegation | Twin → bounded Agent Fleet delegation |
| `mcp.client` | MCP integration | Host-connected capability access |
| `plugins.runtime` | plugin runtime | Packaged extensions behind policy |
| `automation.schedule` | cron/scheduled tasks | Triggered/scheduled Twin work |
| `runtime.checkpoint` | checkpoints | Recovery/continuation |
| `runtime.api.capabilities` | capability API | Machine-readable discovery |
| `runtime.api.skills` | skills API | Installed skill discovery |
| `runtime.api.toolsets` | toolsets API | Active toolset discovery |

Provider/model functionality is intentionally not part of the user-facing Twin
capability contract. It is an internal cognitive-compute concern.

## Configuration Agent procedure

### 1. Discover

Accept a non-secret runtime snapshot from host-connected discovery. Preferred
evidence is the Hermes machine-readable API capability/skill/toolset surfaces.

Never accept documentation alone as proof that a particular host instance is ready.

### 2. Identify

Bind the discovered runtime to:

```text
tenant
workspace
host/runtime identity
Twin runtime profile
observed version
observed timestamp
```

Do not persist bearer tokens, cookies, provider keys, or raw OAuth credentials.

### 3. Normalize

Map the observed Hermes feature names into the semantic IDs in this skill.

Unknown features may be retained as metadata but MUST NOT become executable IW
capabilities until classified.

### 4. Dedupe

A refresh of the same host/runtime/version updates the learned snapshot. It does
not create another Twin.

### 5. Compare against desired Twin profile

Required baseline:

```text
twin.identity.soul
twin.context.project
continuity.sessions
continuity.session_search
memory.persistent
skills.registry
skills.auto_load
tools.toolsets
agents.delegate
mcp.client
runtime.api.capabilities
```

Recommended:

```text
plugins.runtime
automation.schedule
runtime.checkpoint
runtime.api.skills
runtime.api.toolsets
```

### 6. Compile readiness

```text
READY
= all required capabilities runtime-verified

PARTIAL
= runtime identified and usable, but one or more required capabilities are missing/unverified

BLOCKED
= runtime not reachable/identified, authority context missing, or continuity cannot be preserved
```

Readiness is evidence, not activation.

### 7. Compile desired runtime profile

The desired profile MUST express semantic behavior, not model names.

```yaml
surface: twin
runtime: hermes-agent
human_ai_coordination: twin_only
identity:
  soul: required
  iw_canon: required
continuity:
  preserve_existing_sessions: true
  session_search: required
  promote_to_spine: governed_only
skills:
  mode: minimal_autoload
delegation:
  enabled: true
  results_return_to_twin: true
mcp:
  source: connected_ecosystem
capabilities:
  source: capability_fabric
models:
  visibility: hidden
  selection: automatic
writes:
  route: governed_capability_path
```

### 8. Activate narrowly

Configuration does not load every Hermes skill/tool/plugin/MCP.

Activation Hub selects the smallest runtime projection required by current Work,
Business Context, principal, policy, health, and capability need.

## Identity and doctrine mapping

Use Hermes identity/context primitives according to responsibility:

- **SOUL** — Twin identity and stable behavioral character.
- **Project/workspace context** — SpineWorkspace doctrine, canon, repository/workspace rules.
- **USER/personal profile** — user-specific preferences and stable personal context.
- **Persistent memory** — curated continuity, not canonical business truth.
- **Session store/search** — historical evidence and recall.

Do not put the full architecture into SOUL. Keep identity separate from workspace
operating doctrine.

## Continuity law

Existing Hermes sessions are preserved before any migration or configuration change.

```text
raw session/message/tool history
        ↓
historical evidence
        ↓
selective continuity extraction
        ↓
governed memory
        ↓
reconciled facts only
        ↓
Spine
```

Never bulk-inject all historical sessions into the active context.

## Delegation law

```text
Human
  ↓
Twin (Hermes)
  ↓
authorized Agent Fleet
  ↓
bounded delegated work
  ↓
Agent result/evidence
  ↓
Twin
  ↓
Human
```

Delegated agents do not become separate human-facing assistants.

## Execution law

Hermes tools are not an authority shortcut.

Read-only/local developer capabilities may be used only when explicitly granted.
Consequential business effects MUST resolve through semantic IW capabilities and
the governed execution path.

```text
Twin / delegated Agent
  → CapabilityIntent
  → Capability Fabric
  → One Auth
  → Governance / approval
  → Governed Execution Runtime
  → MCP / Connector / Tool / API
  → Observe / Reconcile
  → Spine
```

## Model-routing law

The normal user never selects a model.

Hermes model/provider configuration is internal. Prefer a single SpineWorkspace
routing boundary (OmniRoute) as Hermes' upstream OpenAI-compatible endpoint where
supported. Do not create a second product-level routing policy in Hermes.

## Forbidden configurations

The Configuration Agent MUST reject or mark BLOCKED any profile that:

- exposes model selection as normal Twin UX;
- creates more than one user-facing Twin;
- lets delegated agents communicate around the Twin as peers to the human;
- loads every discovered skill/tool/MCP by default;
- stores raw credentials in configuration state;
- treats session history or memory as Spine truth;
- gives Hermes direct canonical Spine mutation authority;
- lets plugins/tools bypass One Auth, Governance, or reconciliation;
- silently reconnects revoked provider bindings;
- replaces an approved execution route after approval.

## Output contract

The Configuration Agent returns:

```typescript
type HermesTwinConfigurationResult = {
  runtimeId: "hermes-agent";
  learnedAt: string;
  readiness: "READY" | "PARTIAL" | "BLOCKED";
  verifiedCapabilities: string[];
  missingRequiredCapabilities: string[];
  warnings: string[];
  desiredProfile: {
    surface: "twin";
    humanAiCoordination: "twin_only";
    modelVisibility: "hidden";
    modelSelection: "automatic";
    preserveExistingSessions: true;
    delegationReturnsToTwin: true;
    governedWritesOnly: true;
  };
};
```
