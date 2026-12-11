import { describe, expect, it } from "vitest";
import {
  composeGovernedContextProjection,
  ContextProjectionDeniedError,
} from "./governed-context-projection";

const entity = {
  tenantId: "tenant-a",
  entityId: "account-acme",
  entityType: "account",
  fields: {
    name: "Acme Corporation",
    health: { score: 72, risk: "renewal" },
    sales: { pipeline: 250000, expansion: 50000 },
    finance: { overdueBalance: 42000 },
    support: { openTickets: 4 },
  },
  evidence: [
    {
      evidenceId: "ev-crm",
      sourceRef: "hubspot:company:101",
      observedAt: "2026-11-14T10:00:00.000Z",
      fieldPaths: ["name", "sales.pipeline", "sales.expansion"],
    },
    {
      evidenceId: "ev-support",
      sourceRef: "zendesk:organization:501",
      observedAt: "2026-11-14T10:01:00.000Z",
      fieldPaths: ["support.openTickets", "health.risk"],
    },
    {
      evidenceId: "ev-billing",
      sourceRef: "stripe:customer:cus_1",
      observedAt: "2026-11-14T10:02:00.000Z",
      fieldPaths: ["finance.overdueBalance", "health.score"],
    },
  ],
  observedAt: "2026-11-14T10:02:00.000Z",
  staleAfter: "2026-11-14T11:02:00.000Z",
};

const authority = {
  tenantId: "tenant-a",
  workspaceId: "workspace-a",
  principalId: "principal-a",
  roles: ["account-success-manager"],
  permissions: ["account.read", "success-plan.propose"],
  policyVersion: "policy-7",
  permittedEntityIds: ["account-acme"],
  allowedFieldPaths: ["name", "health", "support"],
  deniedFieldPaths: ["finance"],
};

const accountSuccess = {
  id: "account-success.account-360",
  entityType: "account",
  version: "1.0",
  blocks: [
    { blockId: "profile", title: "Account profile", fieldPaths: ["name"] },
    { blockId: "health", title: "Health", fieldPaths: ["health.score", "health.risk"] },
    { blockId: "support", title: "Support risk", fieldPaths: ["support.openTickets"] },
    { blockId: "finance", title: "Finance", fieldPaths: ["finance.overdueBalance"] },
  ],
  capabilities: ["account.read", "success-plan.propose", "invoice.collect"],
};

describe("composeGovernedContextProjection", () => {
  it("projects one canonical account differently without leaking denied fields or actions", () => {
    const result = composeGovernedContextProjection({
      request: {
        entityId: "account-acme",
        projectionId: accountSuccess.id,
        viewId: "account-360",
        mode: "application",
      },
      authority,
      definition: accountSuccess,
      entity,
      now: new Date("2026-11-14T10:05:00.000Z"),
    });

    expect(result.status).toBe("ready");
    expect(result.blocks.map((block) => block.blockId)).toEqual(["profile", "health", "support"]);
    expect(JSON.stringify(result)).not.toContain("overdueBalance");
    expect(result.availableActions.map((action) => action.capabilityId)).toEqual([
      "account.read",
      "success-plan.propose",
    ]);
    expect(result.evidence.map((item) => item.sourceRef).sort()).toEqual([
      "hubspot:company:101",
      "stripe:customer:cus_1",
      "zendesk:organization:501",
    ]);
  });

  it("gives Twin the same authorized facts rather than unrestricted Fabric access", () => {
    const application = composeGovernedContextProjection({
      request: {
        entityId: "account-acme",
        projectionId: accountSuccess.id,
        viewId: "account-360",
        mode: "application",
      },
      authority,
      definition: accountSuccess,
      entity,
      now: new Date("2026-11-14T10:05:00.000Z"),
    });
    const twin = composeGovernedContextProjection({
      request: {
        entityId: "account-acme",
        projectionId: accountSuccess.id,
        viewId: "account-360",
        mode: "twin",
      },
      authority,
      definition: accountSuccess,
      entity,
      now: new Date("2026-11-14T10:05:00.000Z"),
    });

    expect(twin.blocks).toEqual(application.blocks);
    expect(twin.evidence).toEqual(application.evidence);
    expect(twin.availableActions).toEqual(application.availableActions);
  });

  it("fails closed across tenant and entity boundaries", () => {
    expect(() =>
      composeGovernedContextProjection({
        request: {
          entityId: "account-acme",
          projectionId: accountSuccess.id,
          viewId: "account-360",
          mode: "canvas",
        },
        authority: { ...authority, tenantId: "tenant-b" },
        definition: accountSuccess,
        entity,
      })
    ).toThrowError(ContextProjectionDeniedError);

    expect(() =>
      composeGovernedContextProjection({
        request: {
          entityId: "account-acme",
          projectionId: accountSuccess.id,
          viewId: "account-360",
          mode: "canvas",
        },
        authority: { ...authority, permittedEntityIds: [] },
        definition: accountSuccess,
        entity,
      })
    ).toThrow(/entity scope/);
  });

  it("reports invalidated source context as stale", () => {
    const result = composeGovernedContextProjection({
      request: {
        entityId: "account-acme",
        projectionId: accountSuccess.id,
        viewId: "account-360",
        mode: "application",
      },
      authority,
      definition: accountSuccess,
      entity: { ...entity, invalidatedAt: "2026-11-14T10:03:00.000Z" },
      now: new Date("2026-11-14T10:05:00.000Z"),
    });

    expect(result.status).toBe("stale");
    expect(result.freshness.state).toBe("stale");
  });
});
