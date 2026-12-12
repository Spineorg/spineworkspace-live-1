import { describe, expect, it } from "vitest";

import { evaluateWorkbenchProjectionCoverage } from "./projection-coverage-evaluator";
import type { Capability } from "../types";

function cap(id: string, status: Capability["status"] = "available"): Capability {
  return {
    id,
    name: id,
    description: "",
    category: "test",
    status,
    required_connectors: [],
    connected_connectors: [],
  };
}

describe("evaluateWorkbenchProjectionCoverage", () => {
  it("returns null for projections without a coverage contract", () => {
    expect(
      evaluateWorkbenchProjectionCoverage({
        projectionId: "my-work",
        capabilities: [cap("work.task.read")],
      })
    ).toBeNull();
  });

  it("blocks Account 360 claim for CRM-only tenant", () => {
    const result = evaluateWorkbenchProjectionCoverage({
      projectionId: "account-360",
      capabilities: [cap("crm.account.read")],
    });
    expect(result?.eligibility).toBe("PARTIAL");
    expect(result?.displayLabel).toBe("Account Overview");
  });
});
