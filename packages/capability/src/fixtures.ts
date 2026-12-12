/**
 * Test fixtures for the capability chain.
 *
 * Fixtures live behind an explicit import, never behind a production fallback.
 */

import type { ActorContext, Connection, ExecutionContext } from "./contracts";
import type { ExpectedEffectDraft } from "./execution-plan";

export const TENANT = "ten_acme";
export const OTHER_TENANT = "ten_globex";
export const WORKSPACE = "wsp_revenue";

export const gmailConnection: Connection = Object.freeze({
  id: "con_gmail_acme",
  tenantId: TENANT,
  workspaceId: WORKSPACE,
  connectorId: "cnr_google_workspace",
  connectionType: "google_workspace",
  provider: "gmail",
  grantedScopes: Object.freeze([
    "https://www.googleapis.com/auth/gmail.send",
    "https://www.googleapis.com/auth/gmail.readonly",
  ]),
  status: "healthy",
  ownerActorId: "act_admin",
});

export const salesforceConnection: Connection = Object.freeze({
  id: "con_sfdc_acme",
  tenantId: TENANT,
  workspaceId: WORKSPACE,
  connectorId: "cnr_salesforce",
  connectionType: "salesforce",
  provider: "salesforce",
  grantedScopes: Object.freeze(["api", "refresh_token"]),
  status: "healthy",
});

export const otherTenantGmailConnection: Connection = Object.freeze({
  ...gmailConnection,
  id: "con_gmail_globex",
  tenantId: OTHER_TENANT,
});

export const humanActor: ActorContext = Object.freeze({
  actorId: "act_rep",
  actorType: "human",
  tenantId: TENANT,
  workspaceId: WORKSPACE,
  roles: Object.freeze(["Member"]),
  permissions: Object.freeze(["capability.execute"]),
});

export const approverActor: ActorContext = Object.freeze({
  actorId: "act_manager",
  actorType: "human",
  tenantId: TENANT,
  workspaceId: WORKSPACE,
  roles: Object.freeze(["Manager"]),
  permissions: Object.freeze(["capability.execute", "capability.approve"]),
});

export const twinActor: ActorContext = Object.freeze({
  actorId: "act_twin",
  actorType: "twin",
  tenantId: TENANT,
  workspaceId: WORKSPACE,
  roles: Object.freeze(["Twin"]),
  permissions: Object.freeze(["capability.execute"]),
});

export const executionContext: ExecutionContext = Object.freeze({
  correlationId: "cor_00000000-0000-4000-8000-000000000001",
  origin: "workbench",
  workId: "wrk_deal_4711",
  entityId: "ent_account_88",
  entityType: "account",
});

export const emailSendEffects: readonly ExpectedEffectDraft[] = Object.freeze([
  {
    description: "Send the follow-up email to the customer contact.",
    assertions: Object.freeze({ status: "SENT" }),
  },
]);

export const emailSendInput = Object.freeze({
  to: Object.freeze(["dana@customer.example"]),
  subject: "Following up on your renewal",
  body: "Hi Dana — summarising where we landed on the renewal.",
});
