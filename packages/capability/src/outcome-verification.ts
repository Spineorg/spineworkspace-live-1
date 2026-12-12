/**
 * Outcome verification — the observe/compare step of the governed loop.
 *
 *   outcome_event → build expected effects from the package's resolved routes
 *   → observe actual state → compareEffects → verification verdict
 *
 * Reporter effects are audit claims, never an independent observation.
 * Read-class observations may come from a fresh projection or a trusted
 * point-read callback. Legacy handoffs do not bind approved write assertions,
 * claim time and provider/connection provenance, so this path cannot certify
 * write outcomes. Those reports stay unverifiable until that contract exists.
 * Govern → Hermes executes and verifies its separate immutable plan contract.
 */

import type { Effect } from "./execution-plan";
import type {
  EffectMatch,
  ExecutionLifecycleState,
  ObservedEffect,
} from "./reconciliation";
import { compareEffects } from "./reconciliation";
import { TOOL_CAPABILITIES } from "./catalog";

export type OutcomeVerificationState = ExecutionLifecycleState | "unverifiable";

export interface OutcomeVerification {
  readonly state: OutcomeVerificationState;
  readonly reconciliationId: string;
  readonly expectedCount: number;
  readonly matchedCount: number;
  readonly observationSources: readonly string[];
  readonly mismatchReasons: readonly string[];
  readonly verifiedAt?: string;
}

import type { D1Like } from "./d1-stores";

interface HandoffPayload {
  action?: { kind?: string; target?: string };
  resolved_routes?: { capabilityId?: string; provider?: string }[];
  success_criteria?: { id?: string; description?: string }[];
}

interface ReporterObservedEffect {
  kind?: string;
  operation?: string;
  target_type?: string;
  targetType?: string;
  target_id?: string;
  targetId?: string;
  observed_at?: string;
  observedAt?: string;
  attributes?: Record<string, unknown>;
}

/**
 * Expected effects are stamped from the resolved routes' tool effect
 * signatures — the same source the plan-authority path uses — never from the
 * reporter's claim. `action.target` becomes the expected targetId except for
 * `create` operations, where the provider mints the id.
 */
function expectedEffectsFromPayload(payload: HandoffPayload): Effect[] {
  const target = payload.action?.target?.trim() || undefined;
  const seen = new Set<string>();
  const expected: Effect[] = [];
  for (const route of payload.resolved_routes ?? []) {
    const capabilityId = route.capabilityId;
    if (!capabilityId || !route.provider) return [];
    const routeKey = `${capabilityId}:${route.provider}`;
    if (seen.has(routeKey)) continue;
    seen.add(routeKey);
    // The route's provider disambiguates provider-specific effect signatures.
    const tool = TOOL_CAPABILITIES.find(
      (t) =>
        t.enabled &&
        t.capabilityId === capabilityId &&
        t.provider === route.provider &&
        t.effectSignature
    );
    const sig = tool?.effectSignature;
    if (!sig) return [];
    expected.push({
      kind: sig.kind,
      operation: sig.operation,
      targetType: sig.targetType,
      targetId: sig.operation === "create" ? undefined : target,
      description: `handoff ${capabilityId}`,
    });
  }
  return expected;
}

/**
 * Read-class observation through a fresh edge projection. A projection is
 * not an approved write assertion or a causal provider receipt. Cache absence
 * and database failures cannot prove a deletion or any other provider effect.
 */
async function projectionObservedEffects(
  db: D1Like,
  tenantId: string,
  expected: readonly Effect[],
  dispatchedAt: string
): Promise<ObservedEffect[]> {
  const observed: ObservedEffect[] = [];
  for (const effect of expected) {
    if (!effect.targetId || effect.operation !== "read") continue;
    const row = await db
      .prepare(
        `SELECT id, source_id, status, data, updated_at FROM spine_entities
          WHERE tenant_id = ? AND (source_id = ? OR id = ?)`
      )
      .bind(tenantId, effect.targetId, effect.targetId)
      .first<{
        id: string;
        source_id?: string;
        status?: string;
        data?: string;
        updated_at?: string;
      }>()
      .catch(() => null);

    if (!row || !observationIsFresh(row.updated_at, dispatchedAt)) continue;
    let attributes: Record<string, unknown> | undefined;
    try {
      attributes = row.data ? (JSON.parse(row.data) as Record<string, unknown>) : undefined;
    } catch {
      attributes = undefined;
    }
    observed.push({
      kind: effect.kind,
      operation: effect.operation,
      targetType: effect.targetType,
      targetId: effect.targetId,
      observedAt: row.updated_at!,
      source: "provider_read_back",
      attributes,
    });
  }
  return observed;
}

function observationIsFresh(observedAt: string | undefined, dispatchedAt: string): boolean {
  const observedTime = observedAt ? Date.parse(observedAt) : Number.NaN;
  const dispatchTime = Date.parse(dispatchedAt);
  return Number.isFinite(observedTime) && Number.isFinite(dispatchTime) && observedTime >= dispatchTime;
}

export interface VerifyOutcomeOptions {
  /**
   * Trusted read-class point lookup when projection data is unavailable.
   * This callback cannot supply the missing approved write verification
   * contract. Write handoffs remain unverified even when a callback exists.
   */
  pointReadBack?: (targetId: string, effect: Effect) => Promise<ObservedEffect | null>;
}

export async function verifyOutcome(
  db: D1Like,
  tenantId: string,
  pkg: { package_id: string; payload_json?: string; created_at?: string },
  _body: {
    status?: string;
    evidence?: { kind?: string; details?: Record<string, unknown> }[];
    reconciliation?: {
      finding?: string;
      work_status?: string;
      evidence_label?: string;
      observed_effects?: ReporterObservedEffect[];
    };
  },
  dispatchedAt: string,
  now: string,
  options?: VerifyOutcomeOptions
): Promise<OutcomeVerification> {
  let payload: HandoffPayload = {};
  try {
    payload = pkg.payload_json ? (JSON.parse(pkg.payload_json) as HandoffPayload) : {};
  } catch {
    payload = {};
  }

  const expected = expectedEffectsFromPayload(payload);
  const reconciliationId = `ver_${pkg.package_id.replace(/-/g, "").slice(0, 16)}`;

  // A matching kind/operation/target or recently updated row says nothing
  // about the approved desired fields, actual execution boundary or source
  // connection. Do not certify any write from this incomplete legacy payload.
  const readKind = /^(?:read|get|list|inspect|discover|query|search|describe)$/i;
  if (
    expected.some((effect) => effect.operation !== "read") ||
    (expected.length > 0 && !readKind.test(payload.action?.kind?.trim() ?? ""))
  ) {
    return {
      state: "unverifiable",
      reconciliationId,
      expectedCount: expected.length,
      matchedCount: 0,
      observationSources: [],
      mismatchReasons: ["approved_write_verification_unbound"],
    };
  }

  const projection = await projectionObservedEffects(db, tenantId, expected, dispatchedAt);
  const pointObserved: ObservedEffect[] = [];
  if (options?.pointReadBack && projection.length === 0) {
    for (const effect of expected) {
      if (effect.targetId) {
        try {
          const res = await options.pointReadBack(effect.targetId, effect);
          if (
            res &&
            (res.source === "provider_read_back" || res.source === "provider_event") &&
            observationIsFresh(res.observedAt, dispatchedAt)
          ) {
            pointObserved.push(res);
          }
        } catch {
          // ignore non-fatal point read-back failure
        }
      }
    }
  }
  const observedEffects = [...projection, ...pointObserved];

  const comparison = compareEffects({
    expectedEffects: expected,
    observedEffects,
  });

  const sources = [...new Set(observedEffects.map((o) => o.source))];

  // Distinguish "channels observed and contradicted" from "nothing observable".
  // A claim with no observation channel — including a failure claim — is
  // unverified, not proven true or false.
  const state: OutcomeVerificationState =
    expected.length === 0 || observedEffects.length === 0
      ? "unverifiable"
      : comparison.state;

  const mismatchReasons = comparison.matches
    .flatMap((m: EffectMatch) => m.mismatchReasons)
    .concat(
      comparison.unexpectedEffects.map(
        (o) => `unexpected_effect:${o.kind}/${o.operation}/${o.targetId ?? "unknown"}`
      )
    );

  return {
    state,
    reconciliationId,
    expectedCount: comparison.expectedCount,
    matchedCount: comparison.matchedCount,
    observationSources: sources,
    mismatchReasons,
    verifiedAt: state === "reconciled" ? now : undefined,
  };
}
