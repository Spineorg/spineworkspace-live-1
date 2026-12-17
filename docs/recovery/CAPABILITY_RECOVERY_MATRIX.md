# Cross-codebase capability recovery matrix — 2026-12-14

| Capability | Selected implementation | Recovery decision | Evidence / remaining proof |
|---|---|---|---|
| Organization Base Spine Schema | `packages/spine-schema` | Retain canonical schema and additive namespace-isolated growth | Source verified; host-to-canonical revision proof remains |
| Knowledge Runtime | `services/knowledge` plus `apps/platform/api/services/knowledge-runtime.ts` | Retain enhanced canonical implementation with durable delivery and shared reads | Local tests pass; live identity and provider activation remain |
| Continuity Bridge | `services/mcp-connector/src/continuity-bridge.ts` | Retain existing runtime; do not reduce it to an MCP endpoint | Inbound, outbound and institutional memory loops still need observation |
| Domain Workbenches | `packages/workbenches/src` | Retain all 21 domains through one reusable engine | Same-domain and cross-role activation proof remains |
| Governed execution | `apps/platform/api/services/governed-execution.ts` and `services/govern` | Retain plan/approval/provider/readback/reconciliation boundaries | One real provider workflow remains |
| Billing provider | `apps/platform/api/services/billing-provider.ts` and `services/payment-gateway` | Retain provider-neutral Stripe/Razorpay implementation | Live collection, entitlement and webhook evidence remains |
| Twin interactions | `apps/platform/src/workbench/TwinActions.tsx` and `packages/workbench-ui` | Preserve Store, Ask, Assign and Approve through the shared implementation | Live authorized interaction and refreshed context remain |
| Environment configuration | `config/environments/registry.json` and `apps/platform/api/services/environment-configuration.ts` | Retain declared environment contracts and production-safe path resolution | Deployment observations remain |
| Decision Center | `config/architecture/decision-register.json`, `requirement-register.json`, API and UI | Extend existing authority with requirement and computed evidence validation | 20 decisions and 16 requirements validated; live runtime evidence remains |
| Platform Admin | `apps/platform/src/admin` | Recover the original surface model and render through existing UI primitives and APIs | Browser-verified declarations; authorized live estate and negative-role tests remain |
| Agentic Home | Existing Platform Twin and Workbench surfaces | Do not restore the older standalone Next.js app; it has no unique business logic | Existing surfaces remain; live shared-runtime activation remains |
| Documentation | `apps/docs` | Retain the current deployable documentation application | Host deployment observation remains |
| Lockfile maintenance | `.github/workflows/lockfile-maintenance.yml` | Prepared locally; publication requires an authorized Actions/workflow write path | Runner execution and generated PR review remain |
| MCP federation | `services/mcp-connector` and Spine Network MCP | Keep the ratified public 29-tool contract and internal Bridge aliases separate | Cross-host approved action and independent readback remain |

No recovered module was placed beside an existing implementation merely because an older source tree contained another copy.
