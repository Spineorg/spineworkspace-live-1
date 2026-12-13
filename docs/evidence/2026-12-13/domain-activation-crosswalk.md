# Domain activation crosswalk — review only

**Verified:** the deterministic source inventory and seven focused detector tests. **Blocked:** domain activation. This artifact changes no runtime registry, role exposure, approval policy, generated spreadsheet schema, hostname, deployment, or public MCP tool. It is not an authorization source or generator input.

The [JSON inventory](domain-activation-crosswalk.json) records canonical owners and SHA-256 digests, all 21 packages' entity/view/renderer references, local role defaults, capabilities, workflows, declared agents, and unresolved bindings. It preserves 13 domain apps, 3 shared packages, 18 Platform role-domain groups across 6 roles, 27 projection keys versus the existing 18-object enumeration, 9 legacy Workbench IDs, 12 spreadsheet role IDs, and 12 runtime agents. The public MCP contract remains 29 tools. The 18 groups contain multiple views; they are not 18 individual screens.

| Package | Existing owner | Ontology key | Platform role-domain group |
| --- | --- | --- | --- |
| founder | executive / D01 | Executive | founder |
| sales | sales / D02 | Sales | sales |
| revops | revenue-operations / D03 | RevOps | revops |
| account-success | customer-success / D04 | CustomerSuccess | account-success |
| cs | customer-success / D04 | CustomerSuccess | cs |
| technical-account-success | customer-success / D04 | CustomerSuccess | technical-account-success |
| support | customer-support / D05 | Support | support |
| marketing | marketing / D06 | Marketing | marketing |
| campaigns | marketing / D06 | Marketing | campaigns |
| brandstore | marketing / D06 | Marketing | brandstore |
| finance | finance / D07 | Finance | finance |
| operations | operations / D08 | Operations | operations |
| ops | operations / D08 | Operations | ops |
| product | product / D09 | Product | product |
| engineering | engineering / D10 | Engineering | engineering |
| people | people / D11 | People | unresolved; inactive |
| legal | legal / D12 | Legal | unresolved; inactive |
| platform-administration | platform-administration / D13 | Platform | unresolved; inactive |
| business-intelligence | shared framework | no single owner | business-intelligence |
| book-of-records | shared framework | no single owner | book-of-records |
| knowledge-management | shared framework | no single owner | knowledge-management |

This uses `DOMAIN_APPS`, `DOMAIN_IDENTITIES`, `SHARED_FRAMEWORK_DOMAIN_PACKAGES`, and existing projection/role registries. Ownership partition tests remain in `packages/workbench-config/src/domain-apps.test.ts`; the new tests do not duplicate that suite. Owner projection sets in the JSON describe group ownership, not invented per-package mappings.

## Findings that block an activation proposal

- **People onboarding weakens approval:** `people.onboarding` declares `allowed`, but `people.requisition.create` requires approval. Its onboarding checklist description also does not describe requisition creation. Keep this proposal inactive until the canonical owner selects its capability and policy.
- **Support has the same declared policy defect:** `sla-escalation` declares `allowed`, while `support.ticket.escalate` is `approval_required`. The new detector exposed this additional mismatch. Keep this proposal inactive pending review. Neither finding establishes an actual runtime approval bypass.
- **26 workflow executable bindings remain unverified.** A local capability reference is not a registered executable, organization-owned connection, current human approval, or provider authorization.
- **70 capability bindings remain unverified against the exact canonical catalog namespaces.** Exact semantic/provider-reference matches are recorded where present. A missing match means unresolved wiring; a match alone never grants execution.
- **158 view entity references lack a same-package entity definition.** These are local lookup gaps, not proof that an entity is absent from the canonical schema. A reviewed shared-owner mapping is needed before resolving them. Current role default views and workflow capability references resolve locally; mutation tests detect newly broken references.
- **Package renderer references remain declarative.** None of the declared renderer paths resolves to a source candidate under the consolidated Platform/Workbench `@/` roots. Other namespace references are retained without guessing an owning app. The embedded `WorkbenchApp.tsx` renders existing role fixture views; this does not validate package component exports or real domain CRUD.
- **Agent namespaces remain separate.** Existing domain policy IDs are recorded beside exact runtime ID matches, without equating similarly named twins/skills with the 12 runtime agents. That registry has no canonical domain ID.
- **People, Legal and Platform Administration remain absent from Platform's role-domain groups.** Their exposure is unresolved and inactive in this review. Administration currently has no registered public entry/projection. The existing ownership test describes an internal-only gap, while the registry also reports a missing entry; this review makes no new exposure decision.

## Preserved aliases and unknowns

`PROJECTION_REGISTRY.cs` and `account-success` share an object; `engineering` and `productengineering` share another. Role views and packages stay separate. `resolveDomainApp('cs')` still returns null although the solution-entry contract recognizes `cs` as an Account Success alias. These are different resolver contracts; this review broadens neither.

The keys absent from `getAllProjectionIds()` are `book-of-records`, `business-intelligence`, `businessops`, `campaigns`, `cs`, `engineering`, `founderops`, `knowledge-management`, and `product`. All remain registered. Tests preserve complete registered-key inventory and the existing object subset as separate concepts.

Legacy and generated Workbench IDs retain exact spelling, including `customer_success`, `business_operations`, `technology`, and `human_resources`. Per-package matches mean **identifier equality only**, not semantic equivalence. Missing matches stay unknown. Existing workbook-domain-to-projection mappings and solution-entry aliases/renderer namespaces are included as separate declarations.

Historical repository/host labels in owner files are metadata. They do not authorize access to any old environment or resource. No external service or CI operation was performed.

## Reproduce and interpret the checks

From the repository root with Node 22 and the already installed `tsx` dependency:

```sh
node tools/verify-domain-activation.mjs --check
node --test tests/domain-activation-review.test.mjs
node tools/verify-domain-activation.mjs --require-activation-ready
```

`--check` exits 0 when the review inventory matches current owners; its output still says `activation: blocked` and lists defects. The seven tests passed with Node 22.24.0. They cover deterministic inventory, aliases/enumeration, both current approval defects, stricter/unknown policies, malformed references, inactive boundaries, and CLI status. The activation command intentionally exits **2**: source checks cannot supply live acceptance evidence. No provider, Docker, or deployment readiness is asserted.

After an owner-approved source decision, `node tools/verify-domain-activation.mjs --write-review` refreshes only the review JSON. It never modifies canonical owners or generated spreadsheet files. Review the resulting diff before accepting updated evidence.

Next owner decisions: People onboarding capability, Support escalation policy, cs/account-success semantics, enumeration exclusions, role exposure, and explicit renderer/entity/capability/agent bindings. Any later selected activation still requires separately authorized identity, provider, durable approval, execution/readback/reconciliation and runtime evidence. This source review does not wait on or resolve the separate CI lane.
