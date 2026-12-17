# User journey — Customer Zero

This is the target journey for Founder Ops and the acceptance path for the [bottom-to-top build sequence](BUILD_SEQUENCE.md). Each step needs recorded evidence before it can be presented as working.

1. **Set up the organization.** Enter through Marketing, Platform, Workspace or an authorized AI host. One Auth resolves the user, role and workspace. Platform provisions one Base Spine Schema for the organization before connector onboarding.
2. **Bring an existing host connection.** Connect an eligible host and see the CRM and billing capabilities it actually exposes. Grant Spine scoped use of those capabilities. The owning host keeps its provider credentials; an authorization denial ends that request.
3. **See the first CRM records and KPIs.** The Continuity Bridge discovers, aligns, normalizes and hydrates records without a mapping screen. Inspect the source, freshness and confidence on the resulting records and metrics. Low-confidence or conflicting mappings go to exceptions. Pipeline Value and Win Rate appear only when their data and evidence gates pass.
4. **Add billing coverage.** Reuse the existing billing capability. Finance and retention KPIs become eligible as billing coverage satisfies their dependencies. Missing or stale evidence remains visible; it is never converted into a zero.
5. **Share the same truth across roles.** The founder and customer success manager see different authorized projections of the same canonical records. An invited member inherits the current organization schema, including validated extensions, with their own role permissions.
6. **Delegate and approve work.** Ask Twin from Workspace or an authorized host. A real model response has a scoped run receipt. When a consequential action is needed, review the exact proposal and plan hash. The owning host executes after human approval; independent readback reconciles the result before the Bridge refreshes projections.
7. **Resume and revoke.** The next session sees permitted continuity evidence. Revoking the capability closes its route immediately, marks dependent projections stale or unavailable and preserves the audit trail.

## What the first acceptance run records

- The organization schema version at provisioning, after additive CRM and billing changes, and as seen by the later member.
- One existing host exposing two capabilities, with scoped grants and no second provider OAuth consent or credentials in Spine.
- Canonical record IDs, revisions and provenance; deterministic KPI results and explicit states for unmet evidence gates.
- Founder and customer success projections referencing the same record revisions, plus cross-tenant and private-to-organization denials.
- The scoped model run, human approval, owning-host execution, independent readback, reconciliation and revoked route.

The operator uses Service Management to inspect inventory, runner bindings, topology and observed health. These are operator checks; ordinary onboarding does not require runner management or Mapping Studio.

Only a current administrator maps KPIs and adjusts KPI-linked goal settings. Other roles browse the catalog and consume their authorized KPI results. Evaluation runs automatically when the approved mapping and required evidence are available.
