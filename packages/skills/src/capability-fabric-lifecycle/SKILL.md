---
name: capability-fabric-lifecycle
description: >
  Unified lifecycle across Providers, Apps, Tools, Plugins, and MCPs — discover,
  normalize, govern, and bind without carrying raw credentials.
license: Apache-2.0
metadata:
  author: spineworkspace
  version: "1.0.0"
  pack: mcp
---

# Capability Fabric Lifecycle Skill

Governs the full capability lifecycle from discovery through authorization,
execution, independent readback, and revocation.

## Lifecycle Invariants

1. **Discovery is not eligibility:** `platform.host_environment_inventory` records discovered host tools, while `spine.connection_binding` holds authorized and healthy bindings.
2. **Host-first resolution precedence:** `host_native` → `spine_canonical` → `managed_live` → `spine_cache` → `activation_required` → `unavailable`.
3. **Authorization denial is terminal:** Never fall back to another credential route after an authorization denial.
4. **No raw credentials in memory or manifests:** Bind capabilities by reference through One Auth and Infisical/vault references.
5. **Consequential writes require human approval:** Connectivity never implies mutating execution authority.

## Key Artifacts

- `packages/capability/src/unified-mcp-registry.ts`
- `services/mcp-pool/src/registrations.ts`
- `packages/integrations/src/index.ts`
- `config/connectors/registry.json`
