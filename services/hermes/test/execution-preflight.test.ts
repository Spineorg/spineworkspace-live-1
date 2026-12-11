import { describe, expect, it } from "vitest";
import { governExecutionPreflight } from "../src/execution-preflight";
import { buildAuthority } from "./govern-stub";

describe("mandatory Hermes pre-dispatch authority receipt", () => {
  it("binds the receipt to the immutable plan and decision", async () => {
    const authority = await buildAuthority();
    const requests: Request[] = [];
    const check = governExecutionPreflight(
      {
        async fetch(request) {
          requests.push(request);
          return Response.json({
            allowed: true,
            plan_hash: authority.plan.planHash,
            decision_id: authority.decision.id,
          });
        },
      },
      "local-test"
    );
    await check({ ...authority, approvedBy: "manager" });
    expect(await requests[0].json()).toEqual({
      execution_plan_id: authority.plan.id,
      governance_decision_id: authority.decision.id,
      approved_by: "manager",
    });
    expect(requests[0].headers.get("x-tenant-id")).toBe(authority.plan.tenantId);
  });
  for (const status of [403, 409, 404, 500, 503])
    it(`refuses upstream ${status}`, async () => {
      const authority = await buildAuthority();
      const check = governExecutionPreflight(
        {
          async fetch() {
            return Response.json({}, { status });
          },
        },
        "local-test"
      );
      await expect(check(authority)).rejects.toThrow();
    });
  for (const body of [
    null,
    {},
    { allowed: true },
    { allowed: true, plan_hash: "foreign", decision_id: "foreign" },
  ])
    it(`refuses malformed receipt ${JSON.stringify(body)}`, async () => {
      const check = governExecutionPreflight(
        {
          async fetch() {
            return Response.json(body);
          },
        },
        "local-test"
      );
      await expect(check(await buildAuthority())).rejects.toThrow();
    });
});
