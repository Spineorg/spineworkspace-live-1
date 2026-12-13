# Agent entry point

Every coding session in this repository starts with the Architecture Decision Center. Conversation memory from another host is not authority.

## Read before changing code

1. `config/architecture/decision-register.json` — accepted, superseded and proposed decisions with implementation status and pending evidence.
2. `docs/canonical/adr/README.md` and the ADRs it indexes.
3. `docs/planning/MASTER_PLAN.md` — the combined plan: decisions, current state, recovery inventory, workstreams and evidence still owed.
4. `docs/planning/BUILD_SEQUENCE.md` — the binding bottom-to-top build order and acceptance path.
5. `docs/canonical/FINAL_ARCHITECTURE.md` — consolidated architecture: repository estate, applications, binding surfaces, Fabric, identity, current-state gap.
6. `docs/canonical/FINAL_DECISIONS.md` — readable decision index: register state, founder directions pending registration, open decisions, evidence owed.
7. `docs/canonical/FINAL_INFRASTRUCTURE.md` — runtime, environments, service portability, data stores, delivery, secrets, recovery gaps.
8. `docs/PROJECT_KNOWLEDGE.md` — repository knowledge and dated amendments.

The Platform UI exposes the same register at **Develop & Consume → Architecture Decisions**.

## Rules

- An accepted decision is binding. Do not implement against a superseded decision.
- A superseded decision remains in the register with a `supersededBy` pointer. It is history.
- When work changes a decision's state, update `implementationStatus` and `pendingEvidence` in the register. An `in_progress` decision must list what evidence is still missing.
- Changing an accepted decision requires a new ADR, a register entry, and a `supersededBy` link from the old decision.
- Never present a declared, configured or built state as observed provider evidence. Declared, observed, executed, read back and reconciled are separate states.
- Preserve historical evidence. Do not rewrite dated records to match a new decision; supersede them.

## Validation before a pull request

- `npx --yes pnpm@9.15.9 build`
- `npx --yes pnpm@9.15.9 test`
- `node tools/release.mjs --check`
- `node tools/deploy.mjs --check`
- `node tools/sync-skills.mjs --check`

The CI baseline is Node 22 and pnpm 9.15.9. Local Node versions may be newer; do not change the baseline to match a local machine.
