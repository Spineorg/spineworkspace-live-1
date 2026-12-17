---
name: cognitive-model-routing
description: >
  Multi-provider cognitive model routing with pre-inference redaction, token
  budget enforcement, and learned tier preferences via @spineworkspace/model-gateway.
license: Apache-2.0
metadata:
  author: spineworkspace
  version: "1.0.0"
  pack: core
---

# Cognitive Model Routing Skill

Enforces governed model selection, redaction, and budget compliance across
all backend inference workers and agent runs.

## Routing Invariants

1. **No unmediated provider calls:** Backend workers must route LLM inference exclusively through `@spineworkspace/model-gateway` (`createTenantModelGateway`) — never raw `fetch()` or direct provider SDK calls.
2. **Explicit unconfigured states:** Never simulate live provider availability when endpoints or credentials are missing.
3. **Scoped run evidence:** Record model route selection, token counts, and outcome states in tenant/workspace-scoped `agent_runs` without persisting raw secret prompts.
4. **Catalog discipline:** Admit providers and models only through `@spineworkspace/models.dev` contracts.

## Key Artifacts

- `packages/model-gateway/`
- `packages/models.dev/`
- `services/ai-provider-mcp/`
- `apps/platform/api/services/model-delegation.ts`
