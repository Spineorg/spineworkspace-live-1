import { describe, expect, it } from "vitest";

import {
  buildHermesWorkbenchReference,
  parseHermesExecutePayload,
  projectionCacheKeysForWorkbenchClosure,
  verificationFromHermesPayload,
} from "./workbench-hermes-closure";

describe("workbench-hermes-closure", () => {
  it("parses Hermes execute payloads", () => {
    expect(parseHermesExecutePayload({ foo: 1 })).toBeNull();
    expect(
      parseHermesExecutePayload({
        reconciliation: { id: "rec_1", state: "reconciled", matches: [] },
      })?.reconciliation?.id
    ).toBe("rec_1");
  });

  it("maps reconciled Hermes state to verification", () => {
    const verification = verificationFromHermesPayload(
      {
        reconciliation: {
          id: "rec_1",
          state: "reconciled",
          matches: [{ matched: true }],
        },
        complete: true,
      },
      "2026-10-03T00:00:00.000Z"
    );
    expect(verification.state).toBe("reconciled");
    expect(verification.verifiedAt).toBeTruthy();
    expect(verification.matchedCount).toBe(1);
  });

  it("builds Salesforce reference and projection invalidation keys", () => {
    const ref = buildHermesWorkbenchReference(
      "salesforce.account.update",
      {
        execution_id: "ex_1",
        reconciliation: { id: "rec_1", state: "reconciled", matches: [] },
      },
      "001XK0042"
    );
    expect(ref.accountId).toBe("001XK0042");
    const keys = projectionCacheKeysForWorkbenchClosure(
      { tenantId: "ten_acme", userId: "u", role: "member" },
      "/workspace/work/accounts",
      "salesforce.account.update",
      "ent_1"
    );
    expect(keys).toContain("projection:ten_acme:/workspace/work/accounts");
    expect(keys).toContain("projection:ten_acme:entity:ent_1");
  });
});
