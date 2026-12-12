import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { createGovernedExecutionStore } from "../../../../packages/database/src/governed-execution";
import { createOrganizationMemoryStore } from "../../../../packages/database/src/organization-memory";
import { getOrganizationMemoryProjection } from "./organization-memory";
import type { KimiHostObservationInput, KimiHostObservationResult } from "../../../../contracts/ingestion";

type KimiScope = { tenantId: string; workspaceId: string };
type ConnectorProvider = { provider: string; state: string };

function connectorManifest(): { capabilities: ConnectorProvider[] } {
  return JSON.parse(readFileSync(new URL("../../../../config/hosts/kimi-connector.json", import.meta.url), "utf8"));
}

export function observationPlanHash(scope: KimiScope, input: Pick<KimiHostObservationInput, "provider" | "providerObjectId" | "title" | "body" | "sourceRevision">) {
  const identity = JSON.stringify({
    tenantId: scope.tenantId,
    workspaceId: scope.workspaceId,
    provider: input.provider,
    providerObjectId: input.providerObjectId,
    title: input.title,
    body: input.body,
    sourceRevision: input.sourceRevision,
  });
  return `sha256:${createHash("sha256").update(identity).digest("hex")}` as const;
}

export async function ingestKimiHostObservation(scope: KimiScope, input: KimiHostObservationInput): Promise<KimiHostObservationResult> {
  const manifest = connectorManifest();
  const provider = manifest.capabilities.find(item => item.provider === input.provider);
  if (!provider || provider.state !== "host_connected") throw new Error("host_connection_unavailable");
  if (!input.providerObjectId.trim() || !input.sourceRevision.trim()) throw new Error("source_revision_required");
  if (input.title.trim().length < 3 || input.body.trim().length < 3) throw new Error("context_fields_required");
  if (input.evidenceRefs.length === 0 || input.evidenceRefs.length > 10) throw new Error("evidence_refs_invalid");
  const expectedHash = observationPlanHash(scope, input);
  if (input.planHash !== expectedHash) throw new Error("observation_plan_mismatch");

  const executionStore = createGovernedExecutionStore();
  const originEventId = `kimi:${input.provider}:${input.providerObjectId}`;
  const current = await getOrganizationMemoryProjection(scope.tenantId, scope.workspaceId);
  const duplicate = (await executionStore.listSync(scope.tenantId, scope.workspaceId)).some(event => event.originEventId === originEventId);
  if (duplicate) {
    return {
      state: "deduplicated",
      host: "kimi",
      canonicalWrite: "not_permitted",
      projection: current,
      journal: { duplicatePrevented: true, outboundWriteTriggered: false },
    };
  }

  await executionStore.appendSync({
    originEventId,
    tenantId: scope.tenantId,
    workspaceId: scope.workspaceId,
    providerId: input.provider,
    connectionId: `kimi:${input.provider}`,
    direction: "inbound",
    state: "host_observation_admitted",
    planHash: expectedHash,
  });
  await createOrganizationMemoryStore().appendEvent(scope.tenantId, scope.workspaceId, {
    eventType: "connector.readback",
    providerId: input.provider,
    connectionId: `kimi:${input.provider}`,
    evidence: input.readback === "matched" ? "observed" : "not_observed",
    correlationId: `corr_kimi_${input.providerObjectId}`,
    planHash: expectedHash,
    payload: {
      name: input.title.trim(),
      scope: "Workspace",
      state: "pending_governed_review",
      readback: input.readback,
      dispatched: false,
      body: input.body.trim(),
      sourceRevision: input.sourceRevision,
      evidenceRefs: input.evidenceRefs,
      host: "kimi",
    },
  });
  await executionStore.appendSync({
    originEventId: `${originEventId}:projection`,
    tenantId: scope.tenantId,
    workspaceId: scope.workspaceId,
    providerId: input.provider,
    connectionId: `kimi:${input.provider}`,
    direction: "outbound",
    state: "projection_refreshed",
    planHash: expectedHash,
  });

  return {
    state: "pending_governed_review",
    host: "kimi",
    canonicalWrite: "not_permitted",
    projection: await getOrganizationMemoryProjection(scope.tenantId, scope.workspaceId),
    journal: { duplicatePrevented: false, outboundWriteTriggered: false },
  };
}
