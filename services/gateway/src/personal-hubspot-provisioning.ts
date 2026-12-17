import type { PersonalHubSpotIntakeRow } from "@spineworkspace/capability";
import {
  provisioningBindingProjectionSchema,
  type PersonalActivation,
  type ProvisioningBindingProjection,
  type ProvisioningLifecycleFact,
} from "@spineworkspace/contracts";

const HUBSPOT_RESOURCE_ID = "connector:hubspot";
const AUTHORITY_SOURCE = "gateway.personal_hubspot_intake_authority";
const RECEIPT_SOURCE = "pipeline.personal_intake_receipt";

function fact(
  dimension: ProvisioningLifecycleFact["dimension"],
  state: ProvisioningLifecycleFact["state"],
  source: string | null,
  observedAt: string | null,
  reason: string | null = null
): ProvisioningLifecycleFact {
  return { dimension, state, source, observedAt, reason };
}

/**
 * Read-only projection over the existing Gateway-owned HubSpot activation.
 * The authority SQL has already revalidated the current intent, grant,
 * connection health, membership, and exact owned Work before this runs.
 */
export function projectPersonalHubSpotProvisioning(
  row: PersonalHubSpotIntakeRow,
  activation: PersonalActivation,
  observedAt = new Date().toISOString()
): ProvisioningBindingProjection {
  const executable = ["queued", "delivery_unconfirmed", "verified"].includes(activation.state);
  const verified = activation.state === "verified" && activation.receipt !== null;

  return provisioningBindingProjectionSchema.parse({
    version: "provisioning-binding.v1",
    bindingId: activation.id,
    bindingVersion: row.intent_version,
    resourceId: HUBSPOT_RESOURCE_ID,
    resourceKind: "connector",
    provisioner: "gateway_activation",
    authority: {
      scope: "user",
      targetId: row.actor_id,
      tenantId: row.tenant_id,
      workspaceId: row.workspace_id,
      principalId: row.actor_id,
      environmentId: null,
    },
    workflowState: verified
      ? "active"
      : activation.state === "pending"
        ? "authorized"
        : "activating",
    facts: [
      fact("registered", "not_reported", null, null),
      fact("configured", "confirmed", AUTHORITY_SOURCE, observedAt),
      fact("authorized", "confirmed", AUTHORITY_SOURCE, observedAt),
      fact("connected", "confirmed", AUTHORITY_SOURCE, observedAt),
      fact("healthy", "confirmed", AUTHORITY_SOURCE, observedAt),
      executable
        ? fact("executable", "confirmed", AUTHORITY_SOURCE, observedAt)
        : fact("executable", "pending", null, null),
      verified
        ? fact("verified", "confirmed", RECEIPT_SOURCE, activation.receipt!.committedAt)
        : fact("verified", "pending", null, null),
    ],
    auditReference: row.trace_id,
    updatedAt: activation.updatedAt,
  });
}
