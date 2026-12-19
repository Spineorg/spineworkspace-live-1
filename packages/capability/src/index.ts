/**
 * @spineworkspace/capability
 *
 * Canonical Capability Fabric: the single runtime contract for
 *
 *   Intent → Capability → Tool Capability → Connection → Governance
 *     → Approval → Hermes → Provider → Reconciliation → Promotion
 *
 * This package is deliberately dependency-free and contains no provider SDK,
 * no HTTP client and no storage driver, so it can be imported by every service
 * on the chain without dragging provider logic across the boundary.
 */

export * from "./runtime-result";
export * from "./contracts";
export * from "./binding-authority";
export * from "./mcp-runtime-binding";
// Canonical account → source record → connection (ADR-2026-11-13-03)
export * from "./account-source-target";
export * from "./s5-route-authority";
export * from "./risk-taxonomy";
export * from "./canonical-json";
export * from "./registry";
export * from "./execution-plan";
export * from "./governance";
export * from "./role-permissions";
export * from "./approval";
export * from "./authorization";
export * from "./reconciliation";
export * from "./promotion";
export * from "./return-path";
export * from "./execution";
export * from "./effect-chain";
export * from "./d1-stores";
export * from "./catalog";
export * from "./fabric";
export * from "./resolver";
export * from "./source-providers";
export * from "./spine-read-anchor";
export * from "./outcome-verification";
export * from "./host-capability-contract";
export * from "./authority-lineage";
export * from "./governed-service-dispatch";
export * from "./twin-governed-capability-actions";

/**
 * Retained for existing capability service binding shape. New code should
 * use ToolCapability, which carries provider, version, risk and reversibility.
 *
 * @deprecated Use {@link ToolCapability}.
 */
export interface CapabilityBinding {
  capabilityId: string;
  provider: "mcp" | "rest" | "native" | "internal";
  endpoint: string;
  requiresGovernance: boolean;
}

export * from "./personal-hubspot-grant";
export * from "./approved-hubspot-source";
export * from "./personal-hubspot-intake";

export * from "./plan-domain-authority";
export type { ExecutionRefusal } from "./execution-refusal";

export * from "./registry-validation";
export * from "./unified-mcp-registry";
export * from "./integration-fabric";
