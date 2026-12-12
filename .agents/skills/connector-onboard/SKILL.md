---
name: connector-onboard
description: "Onboard connectors through the organization Base Spine Schema, host-first capability reuse, AI extraction and mapping, additive growth, and evidence-based activation."
---

# Connector Onboard

Start with the organization-wide Base Spine Schema, not a provider-specific mapping screen. Role, department, industry, and solution views remain projections of that schema.

## Required sequence

1. Establish the organization's canonical objects, invariant fields, relationships, KPI families, and ownership boundaries before connector onboarding.
2. Reuse an existing host-controlled integration first. Use a managed provider second and a native adapter last. Capability reuse does not mean credential reuse; the host retains OAuth and connection ownership.
3. Use authorized discovery to extract provider objects, fields, types, relationships, samples, and metadata. Never invent provider schema or availability.
4. Let AI perform semantic mapping to canonical fields and provider-object classes. Standard provider fields and KPIs are not manually mapped by users. Mapping Studio is reserved for customized services and reviewed exceptions.
5. Apply additive, namespace-isolated schema growth only. Do not mutate protected base fields or create connector-specific canonical forks.
6. Activate applicable KPI definitions from actual canonical coverage. Missing dependencies remain `activation_required` or `unavailable`; never fabricate coverage.
7. Preserve lifecycle truth: registered, configured, authenticated, available, degraded, disabled, revoked, deprecated, and unreachable are distinct states. Do not delete a broken integration merely to hide its history.
8. Generate authorized projections only after binding and evidence checks. Consequential writes still follow proposal/planHash → human approval → execution → independent readback → reconciliation → audit.

## Security and federation

- Store no inline credentials. Use approved server-side secret references and never place credentials in URLs.
- Spine Network MCP and IW Continuity MCP may federate an already connected host capability across hosts without another provider integration.
- The Continuity Bridge is the internal connect-and-sync runtime, not merely an MCP endpoint. The public 29-tool MCP contract must not change during onboarding.
- AI never writes directly to the Spine (SSOT), and no integration is marked connected from declaration alone.
