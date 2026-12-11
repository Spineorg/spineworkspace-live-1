import { describe, expect, it } from "vitest";

import {
  canDispatchViaGovernedChain,
  deriveWorkspaceId,
  GOVERNED_SALESFORCE_CAPABILITY_ID,
} from "./governed-service-dispatch";
import {
  extractSalesforceUpdateFields,
  resolveSalesforceAccountRef,
  resolveTwinGovernedCapability,
  twinCanUseGovernedChain,
} from "./twin-governed-capability-actions";

describe("governed-service-dispatch helpers", () => {
  it("derives workspace id from tenant slug", () => {
    expect(deriveWorkspaceId({ tenantId: "ten_acme", userId: "u", role: "member" })).toBe(
      "wsp_acme"
    );
  });

  it("enables governed dispatch only for Salesforce updates with bindings", () => {
    const govern = { fetch: async () => new Response() };
    const hermes = { fetch: async () => new Response() };
    expect(
      canDispatchViaGovernedChain(
        { GOVERN: govern, HERMES: hermes, SERVICE_SECRET: "sec" },
        GOVERNED_SALESFORCE_CAPABILITY_ID,
        "sec"
      )
    ).toBe(true);
    expect(
      canDispatchViaGovernedChain(
        { GOVERN: govern, HERMES: hermes, SERVICE_SECRET: "sec" },
        "slack.message.send",
        "sec"
      )
    ).toBe(false);
  });
});

describe("twin governed capability actions", () => {
  it("maps salesforce action keys", () => {
    expect(resolveTwinGovernedCapability("salesforce.account.update")?.semanticCapabilityId).toBe(
      "crm.account.update"
    );
    expect(resolveTwinGovernedCapability("schedule_health_call")).toBeNull();
  });

  it("detects twin governed chain eligibility", () => {
    const env = {
      GOVERN: { fetch: async () => new Response() },
      HERMES: { fetch: async () => new Response() },
    };
    expect(twinCanUseGovernedChain(env, "salesforce.account.update", "sec")).toBe(true);
    expect(twinCanUseGovernedChain(env, "create_task", "sec")).toBe(false);
  });

  it("resolves Salesforce account ref and field payload", () => {
    expect(
      resolveSalesforceAccountRef(undefined, { accountId: "001XK0042" })
    ).toBe("001XK0042");
    expect(resolveSalesforceAccountRef("001XK0042ABCDEF", {})).toBe("001XK0042ABCDEF");
    expect(extractSalesforceUpdateFields({ accountId: "x", Industry: "Tech" })).toEqual({
      Industry: "Tech",
    });
  });
});
