import { describe, expect, it } from "vitest";

import { createCanonicalRegistry } from "./catalog";
import { CapabilityFabric, StaticConnectionLookup, StaticPolicySource } from "./fabric";
import {
  gmailConnection,
  humanActor,
  emailSendEffects,
  emailSendInput,
  executionContext,
  TENANT,
} from "./fixtures";
import { policySnapshot } from "./governance";

describe("CapabilityFabric binding health", () => {
  it("fails preparation with connection_unhealthy after resolving an unhealthy operational binding", async () => {
    const degraded = { ...gmailConnection, status: "degraded" as const };
    const fabric = new CapabilityFabric(
      createCanonicalRegistry(),
      new StaticConnectionLookup([degraded]),
      new StaticPolicySource(policySnapshot(TENANT))
    );

    const result = await fabric.prepareAction({
      intent: { capabilityId: "email.send", input: emailSendInput },
      actor: humanActor,
      context: executionContext,
      expectedEffects: emailSendEffects,
    });

    expect(result.state).toBe("failed");
    if (result.state !== "failed") return;
    expect(result.error.code).toBe("connection_unhealthy");
    expect(result.error.detail).toMatchObject({ status: "degraded" });
  });
});
