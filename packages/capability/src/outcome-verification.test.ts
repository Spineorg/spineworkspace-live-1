import { describe, expect, it, vi } from "vitest";
import { verifyOutcome } from "./outcome-verification";

type Row = Record<string, unknown>;

/**
 * Minimal D1 stub for the verifier's only query — the spine_entities
 * projection read-back. Rows are matched on tenant + source_id/id.
 */
function createDb(entities: Row[] = []) {
  const stmt = (sql: string, binds: unknown[]) => ({
    first: vi.fn(async () => {
      if (sql.includes("FROM spine_entities")) {
        return (
          entities.find(
            (e) =>
              e.tenant_id === binds[0] &&
              (e.source_id === binds[1] || e.id === binds[2])
          ) || null
        );
      }
      return null;
    }),
    all: vi.fn(async () => ({ results: [] })),
    run: vi.fn(async () => ({ success: true })),
  });
  return {
    prepare: vi.fn((sql: string) => {
      const s = stmt(sql, []);
      return {
        bind: (...binds: unknown[]) => stmt(sql, binds),
        first: s.first,
        all: s.all,
        run: s.run,
      };
    }),
  };
}

const PKG = {
  package_id: "pkg-1",
  created_at: "2026-09-29T10:00:00.000Z",
  payload_json: JSON.stringify({
    action: { kind: "update", target: "acct-7" },
    resolved_routes: [{ capabilityId: "crm.account.update", provider: "salesforce" }],
  }),
};

const READ_PKG = {
  ...PKG,
  payload_json: JSON.stringify({
    action: { kind: "read", target: "acct-7" },
    resolved_routes: [{ capabilityId: "crm.account.read", provider: "salesforce" }],
  }),
};

const DISPATCHED = "2026-09-29T10:00:00.000Z";
const NOW = "2026-09-29T10:05:00.000Z";

describe("verifyOutcome", () => {
  it("keeps a projected write unverified without a bound approval and independent observation contract", async () => {
    const db = createDb([
      {
        id: "e1",
        tenant_id: "t1",
        source_id: "acct-7",
        entity_type: "account",
        status: "active",
        updated_at: "2026-09-29T10:04:00.000Z",
        data: JSON.stringify({ name: "Acme" }),
      },
    ]);
    const v = await verifyOutcome(db as never, "t1", PKG, { status: "success" }, DISPATCHED, NOW);
    expect(v.state).toBe("unverifiable");
    expect(v.verifiedAt).toBeUndefined();
    expect(v.matchedCount).toBe(0);
    expect(v.observationSources).toEqual([]);
    expect(v.mismatchReasons).toContain("approved_write_verification_unbound");
    expect(db.prepare).not.toHaveBeenCalled();
  });

  it("is unverifiable when no channel observed anything", async () => {
    const db = createDb([]);
    const v = await verifyOutcome(db as never, "t1", PKG, { status: "success" }, DISPATCHED, NOW);
    expect(v.state).toBe("unverifiable");
    expect(v.verifiedAt).toBeUndefined();
  });

  it("a stale projection row is not an observation", async () => {
    const db = createDb([
      {
        id: "e1",
        tenant_id: "t1",
        source_id: "acct-7",
        entity_type: "account",
        status: "active",
        updated_at: "2026-09-29T09:00:00.000Z", // predates dispatch
        data: JSON.stringify({ name: "Acme" }),
      },
    ]);
    const v = await verifyOutcome(db as never, "t1", READ_PKG, { status: "success" }, DISPATCHED, NOW);
    expect(v.state).toBe("unverifiable");
    expect(v.verifiedAt).toBeUndefined();
  });

  it("reporter-structured observed effects cannot independently verify a create", async () => {
    const createPkg = {
      ...PKG,
      payload_json: JSON.stringify({
        action: { kind: "create", target: "New Task" },
        resolved_routes: [{ capabilityId: "crm.task.create", provider: "hubspot" }],
      }),
    };
    const db = createDb([]);
    const v = await verifyOutcome(
      db as never,
      "t1",
      createPkg,
      {
        status: "success",
        reconciliation: {
          observed_effects: [
            {
              kind: "crm_task",
              operation: "create",
              target_type: "hubspot_task",
              target_id: "hs-991",
            },
          ],
        },
      },
      DISPATCHED,
      NOW
    );
    expect(v.state).toBe("unverifiable");
    expect(v.matchedCount).toBe(0);
    expect(v.verifiedAt).toBeUndefined();
    expect(v.observationSources).toEqual([]);
  });

  it("undeclared capability families (e.g. delete today) are unverifiable, not failed", async () => {
    // No crm.task.delete tool exists in the catalog — no expectation can be
    // declared, so the claim is unverifiable rather than contradicted.
    const deletePkg = {
      ...PKG,
      payload_json: JSON.stringify({
        action: { kind: "delete", target: "task-5" },
        resolved_routes: [{ capabilityId: "crm.task.delete", provider: "hubspot" }],
      }),
    };
    const db = createDb([
      {
        id: "task-5",
        tenant_id: "t1",
        source_id: "task-5",
        entity_type: "task",
        status: "active",
        updated_at: "2026-09-29T10:04:00.000Z",
        data: "{}",
      },
    ]);
    const v = await verifyOutcome(db as never, "t1", deletePkg, { status: "success" }, DISPATCHED, NOW);
    expect(v.state).toBe("unverifiable");
    expect(v.verifiedAt).toBeUndefined();
  });

  it("mixed writes stay unverified without a bound desired-effect contract", async () => {
    // account.update observes via projection; task.create's targetId is
    // provider-minted, and a reporter claim cannot supply independent proof.
    const multiPkg = {
      ...PKG,
      payload_json: JSON.stringify({
        action: { kind: "update", target: "acct-7" },
        resolved_routes: [
          { capabilityId: "crm.account.update", provider: "salesforce" },
          { capabilityId: "crm.task.create", provider: "salesforce" },
        ],
      }),
    };
    const db = createDb([
      {
        id: "e1",
        tenant_id: "t1",
        source_id: "acct-7",
        entity_type: "account",
        status: "active",
        updated_at: "2026-09-29T10:04:00.000Z",
        data: "{}",
      },
    ]);
    const v = await verifyOutcome(db as never, "t1", multiPkg, { status: "success" }, DISPATCHED, NOW);
    expect(v.expectedCount).toBe(2);
    expect(v.matchedCount).toBe(0);
    expect(v.state).toBe("unverifiable");
    expect(v.verifiedAt).toBeUndefined();
    expect(v.mismatchReasons).toContain("approved_write_verification_unbound");
    expect(db.prepare).not.toHaveBeenCalled();
  });

  it("an independent read observation is not overwritten by a failure claim", async () => {
    const db = createDb([
      {
        id: "e1",
        tenant_id: "t1",
        source_id: "acct-7",
        entity_type: "account",
        status: "active",
        updated_at: "2026-09-29T10:04:00.000Z",
        data: "{}",
      },
    ]);
    const v = await verifyOutcome(db as never, "t1", READ_PKG, { status: "failure" }, DISPATCHED, NOW);
    // Independent read observed the target despite the failure claim; the
    // caller flags the contradiction downstream.
    expect(v.state).toBe("reconciled");
  });

  it("is unverifiable when routes carry no catalog effect signature", async () => {
    const unknownPkg = {
      ...PKG,
      payload_json: JSON.stringify({
        action: { kind: "sync", target: "x" },
        resolved_routes: [{ capabilityId: "not.in.catalog", provider: "nope" }],
      }),
    };
    const db = createDb([]);
    const v = await verifyOutcome(db as never, "t1", unknownPkg, { status: "success" }, DISPATCHED, NOW);
    expect(v.state).toBe("unverifiable");
  });

  it("a contradictory reporter effect is still not an independent observation", async () => {
    const db = createDb([]);
    const v = await verifyOutcome(
      db as never,
      "t1",
      PKG,
      {
        status: "success",
        reconciliation: {
          observed_effects: [
            {
              kind: "crm_account",
              operation: "create", // wrong operation — does not correspond to expected update
              target_type: "salesforce_account",
              target_id: "acct-7",
            },
          ],
        },
      },
      DISPATCHED,
      NOW
    );
    expect(v.state).toBe("unverifiable");
    expect(v.matchedCount).toBe(0);
    expect(v.verifiedAt).toBeUndefined();
    expect(v.observationSources).toEqual([]);
    expect(v.mismatchReasons).toContain("approved_write_verification_unbound");
  });

  it("structured evidence details cannot turn a host claim into provider readback", async () => {
    const v = await verifyOutcome(createDb([]) as never, "t1", PKG, {
      status: "success",
      evidence: [{ kind: "crm_account", details: {
        operation: "update", target_type: "salesforce_account", target_id: "acct-7",
      } }],
    }, DISPATCHED, NOW);
    expect(v.state).toBe("unverifiable");
    expect(v.matchedCount).toBe(0);
    expect(v.verifiedAt).toBeUndefined();
    expect(v.observationSources).toEqual([]);
  });

  it("does not let contradictory reporter claims override an independent observation", async () => {
    const db = createDb([{
      id: "e1", tenant_id: "t1", source_id: "acct-7", status: "active",
      updated_at: NOW, data: "{}",
    }]);
    const v = await verifyOutcome(db as never, "t1", READ_PKG, {
      status: "success",
      reconciliation: { observed_effects: [{
        kind: "crm_account", operation: "delete", target_type: "salesforce_account", target_id: "acct-7",
      }] },
    }, DISPATCHED, NOW);
    expect(v.state).toBe("reconciled");
    expect(v.matchedCount).toBe(1);
    expect(v.verifiedAt).toBe(NOW);
    expect(v.observationSources).toEqual(["provider_read_back"]);
  });

  it("a failed projection read does not become an observation", async () => {
    const db = { prepare: () => ({ bind: () => ({ first: async () => { throw new Error("Projection unavailable"); } }) }) };
    const v = await verifyOutcome(db as never, "t1", READ_PKG, { status: "success" }, DISPATCHED, NOW);
    expect(v.state).toBe("unverifiable");
    expect(v.verifiedAt).toBeUndefined();
    expect(v.observationSources).toEqual([]);
  });

  it("does not accept a matching target whose changed field contradicts the claimed desired value", async () => {
    const db = createDb([{
      id: "e1", tenant_id: "t1", source_id: "acct-7", status: "active",
      updated_at: NOW, data: JSON.stringify({ lifecycle_stage: "churned" }),
    }]);
    const pkg = { ...PKG, payload_json: JSON.stringify({
      action: { kind: "update", target: "acct-7", attributes: { lifecycle_stage: "active" } },
      resolved_routes: [{ capabilityId: "crm.account.update", provider: "salesforce" }],
    }) };
    const v = await verifyOutcome(db as never, "t1", pkg, { status: "success" }, DISPATCHED, NOW);
    expect(v.state).toBe("unverifiable");
    expect(v.matchedCount).toBe(0);
    expect(v.verifiedAt).toBeUndefined();
    expect(v.mismatchReasons).toContain("approved_write_verification_unbound");
    expect(db.prepare).not.toHaveBeenCalled();
  });

  it("does not call an unbound point reader to manufacture write verification", async () => {
    const db = createDb([]);
    const pointReadBack = vi.fn(async () => ({
      kind: "crm_account", operation: "update" as const, targetType: "salesforce_account",
      targetId: "acct-7", observedAt: NOW, source: "provider_read_back" as const,
    }));
    const v = await verifyOutcome(db as never, "t1", PKG, { status: "success" }, DISPATCHED, NOW, { pointReadBack });
    expect(v.state).toBe("unverifiable");
    expect(v.verifiedAt).toBeUndefined();
    expect(v.observationSources).toEqual([]);
    expect(pointReadBack).not.toHaveBeenCalled();
    expect(db.prepare).not.toHaveBeenCalled();
  });

  it.each([
    { name: "an undeclared provider", routes: [{ capabilityId: "crm.account.read", provider: "unknown-provider" }] },
    { name: "a partially undeclared route set", routes: [{ capabilityId: "crm.account.read", provider: "salesforce" }, { capabilityId: "undeclared.write", provider: "salesforce" }] },
    { name: "a missing provider", routes: [{ capabilityId: "crm.account.read" }] },
  ])("does not certify $name from the known portion of a package", async ({ routes }) => {
    const db = createDb([{ id: "e1", tenant_id: "t1", source_id: "acct-7", status: "active", updated_at: NOW, data: "{}" }]);
    const pkg = { ...READ_PKG, payload_json: JSON.stringify({ action: { kind: "read", target: "acct-7" }, resolved_routes: routes }) };
    const v = await verifyOutcome(db as never, "t1", pkg, { status: "success" }, DISPATCHED, NOW);
    expect(v.state).toBe("unverifiable");
    expect(v.expectedCount).toBe(0);
    expect(v.verifiedAt).toBeUndefined();
    expect(db.prepare).not.toHaveBeenCalled();
  });

  it("does not certify a write action mislabeled with a read route", async () => {
    const db = createDb([{ id: "e1", tenant_id: "t1", source_id: "acct-7", status: "active", updated_at: NOW, data: "{}" }]);
    const pkg = { ...READ_PKG, payload_json: JSON.stringify({
      action: { kind: "update", target: "acct-7" },
      resolved_routes: [{ capabilityId: "crm.account.read", provider: "salesforce" }],
    }) };
    const v = await verifyOutcome(db as never, "t1", pkg, { status: "success" }, DISPATCHED, NOW);
    expect(v.state).toBe("unverifiable");
    expect(v.verifiedAt).toBeUndefined();
    expect(v.mismatchReasons).toContain("approved_write_verification_unbound");
    expect(db.prepare).not.toHaveBeenCalled();
  });

  it.each([
    { source: "provider_response" as const, observedAt: NOW },
    { source: "provider_read_back" as const, observedAt: "2026-09-29T09:00:00.000Z" },
    { source: "provider_read_back" as const, observedAt: "invalid-date" },
  ])("rejects a read callback without trusted fresh observation ($source/$observedAt)", async ({ source, observedAt }) => {
    const pointReadBack = vi.fn(async () => ({
      kind: "crm_account", operation: "read" as const, targetType: "salesforce_account", targetId: "acct-7", source, observedAt,
    }));
    const v = await verifyOutcome(createDb([]) as never, "t1", READ_PKG, { status: "success" }, DISPATCHED, NOW, { pointReadBack });
    expect(pointReadBack).toHaveBeenCalledTimes(1);
    expect(v.state).toBe("unverifiable");
    expect(v.verifiedAt).toBeUndefined();
    expect(v.observationSources).toEqual([]);
  });

  it("preserves an independent read observation through the existing pointReadBack hook", async () => {
    const db = createDb([]); // No edge projection row yet
    const v = await verifyOutcome(
      db as never,
      "t1",
      READ_PKG,
      { status: "success" },
      DISPATCHED,
      NOW,
      {
        pointReadBack: async (targetId) => ({
          kind: "crm_account",
          operation: "read",
          targetType: "salesforce_account",
          targetId,
          observedAt: NOW,
          source: "provider_read_back",
        }),
      }
    );
    expect(v.state).toBe("reconciled");
    expect(v.verifiedAt).toBe(NOW);
    expect(v.matchedCount).toBe(1);
    expect(v.observationSources).toContain("provider_read_back");
  });
});
