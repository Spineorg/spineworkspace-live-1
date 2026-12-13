/**
 * Workbench closure when approve used Govern → Hermes (reconciliation already ran).
 */

import {
  isPresentableAsComplete,
  type OutcomeVerification,
  type OutcomeVerificationState,
} from "@spineworkspace/capability";

import { deriveWorkspaceId, type GovernedDispatchActor } from "./workbench-governed-dispatch";

export interface HermesExecutePayload {
  state?: string;
  execution_id?: string;
  reconciliation?: {
    id: string;
    state: string;
    matches?: readonly { matched?: boolean }[];
    unexpected_effects?: readonly unknown[];
  };
  complete?: boolean;
  promotable?: boolean;
}

export function parseHermesExecutePayload(providerResult: unknown): HermesExecutePayload | null {
  if (!providerResult || typeof providerResult !== "object") return null;
  const record = providerResult as Record<string, unknown>;
  const reconciliation = record.reconciliation;
  if (!reconciliation || typeof reconciliation !== "object") return null;
  const id = (reconciliation as { id?: unknown }).id;
  if (typeof id !== "string" || !id.trim()) return null;
  return record as HermesExecutePayload;
}

export function buildHermesWorkbenchReference(
  capabilityId: string,
  providerResult: unknown,
  salesforceAccountRef?: string
): Record<string, unknown> {
  const hermes = parseHermesExecutePayload(providerResult);
  if (!hermes?.reconciliation) return {};
  const ref: Record<string, unknown> = {
    hermes_execution_id: hermes.execution_id,
    reconciliation_id: hermes.reconciliation.id,
    reconciliation_state: hermes.reconciliation.state,
    complete: hermes.complete,
    promotable: hermes.promotable,
  };
  if (capabilityId === "salesforce.account.update" && salesforceAccountRef) {
    ref.accountId = salesforceAccountRef;
    ref.salesforce_account_id = salesforceAccountRef;
  }
  if (capabilityId === "spine.proof.echo" && salesforceAccountRef) {
    ref.proofAnchor = salesforceAccountRef;
    ref.provider_reference = salesforceAccountRef;
  }
  return ref;
}

export function verificationFromHermesPayload(
  hermes: HermesExecutePayload,
  now: string
): OutcomeVerification {
  const recon = hermes.reconciliation!;
  const lifecycle = recon.state as OutcomeVerificationState;
  const reconciled = isPresentableAsComplete(recon.state as "reconciled" | "promoted");
  const matches = recon.matches ?? [];
  const matchedCount = matches.filter((m) => m.matched === true).length;
  return {
    state: reconciled ? "reconciled" : lifecycle,
    reconciliationId: recon.id,
    expectedCount: matches.length,
    matchedCount,
    observationSources: ["hermes_reconciliation"],
    mismatchReasons: reconciled
      ? []
      : [`hermes_reconciliation_state:${recon.state}`],
    verifiedAt: reconciled ? now : undefined,
  };
}

export function projectionCacheKeysForWorkbenchClosure(
  actor: GovernedDispatchActor,
  route: string,
  capabilityId: string,
  entityId?: string
): string[] {
  const tenantId = actor.tenantId;
  const workspaceId = deriveWorkspaceId(actor);
  const keys = [
    `projection:${tenantId}:${route}`,
    `projection:${tenantId}:${workspaceId}`,
    `projection:${tenantId}:capability:${capabilityId}`,
  ];
  if (entityId) keys.push(`projection:${tenantId}:entity:${entityId}`);
  return keys;
}

export async function invalidateWorkbenchProjectionCaches(
  cache: KVNamespace | undefined,
  keys: readonly string[]
): Promise<void> {
  if (!cache || keys.length === 0) return;
  await Promise.all(keys.map((key) => cache.delete(key).catch(() => undefined)));
}
