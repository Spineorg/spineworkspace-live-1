import { expect, it, vi } from "vitest";
import { type ReconciliationResult } from "@spineworkspace/capability";
import { GovernAuthorityStore } from "../src/authority";

const receipt: ReconciliationResult = { id: "receipt-fixture", tenantId: "tenant-fixture", workspaceId: "workspace-fixture",
  executionId: "execution-fixture", executionPlanId: "plan-fixture", state: "reconciliation_failed", matches: [],
  unexpectedEffects: [], reconciledAt: "2026-11-10T00:00:00.000Z" };

it.each([false, true])("returns the owner's independent verification value %s only after exact durable acknowledgement", async (verified) => {
  const fetch = vi.fn(async (request: Request) => {
    expect(request.headers.get("x-tenant-id")).toBe(receipt.tenantId);
    return Response.json({ recorded: true, reconciliation_id: receipt.id, independently_verified: verified,
      state: verified ? "reconciled" : "reconciliation_failed" });
  });
  expect(await new GovernAuthorityStore({ fetch }, "fixture-secret").recordReconciliation({ ...receipt, state: verified ? "reconciled" : receipt.state })).toEqual({ independentlyVerified: verified,
    state: verified ? "reconciled" : "reconciliation_failed" });
});

it.each(["network", "non2xx", "malformed", "wrong id", "missing verification", "not recorded"])("refuses %s receipt persistence", async (mode) => {
  const fetch = async () => {
    if (mode === "network") throw new Error("fixture network failure");
    if (mode === "non2xx") return Response.json({ error: "unavailable" }, { status: 503 });
    if (mode === "malformed") return new Response("not json");
    return Response.json({ recorded: mode !== "not recorded", reconciliation_id: mode === "wrong id" ? "foreign" : receipt.id,
      state: "reconciled", ...(mode === "missing verification" ? {} : { independently_verified: true }) });
  };
  await expect(new GovernAuthorityStore({ fetch }, "fixture-secret").recordReconciliation(receipt)).rejects.toThrow("Durable reconciliation recording is unavailable");
});
