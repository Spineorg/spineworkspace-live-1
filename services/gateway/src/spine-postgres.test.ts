import { describe, expect, it } from "vitest";
import {
  kpiDomainsForDepartment,
  readCanonicalKpiRecords,
  writeCanonicalEntity,
  type CanonicalEntityWrite,
  type PgExecutor,
} from "./spine-postgres";

/** Fake pg executor — records statements, answers the version lookup. */
function fakeExec(existing?: { id: string; version: number; payload: string | null }) {
  const calls: { text: string; params: unknown[] }[] = [];
  const exec = async <T = Record<string, unknown>>(text: string, params: unknown[] = []) => {
    calls.push({ text, params });
    if (text.includes("SELECT id, version, payload FROM spine_entities")) {
      return { rows: (existing ? [existing] : []) as T[] };
    }
    if (text.includes("RETURNING id")) {
      return { rows: [{ id: "uuid-new" }] as T[] };
    }
    return { rows: [] as T[] };
  };
  return { exec, calls };
}

const baseWrite: CanonicalEntityWrite = {
  canonicalId: "ent_ev_pkg123",
  entityType: "execution_evidence",
  tenantId: "tenant-cz",
  name: "verify deploy via devin",
  status: "verified",
  payload: { handoff_id: "pkg1", status: "success" },
  canonicalFields: { status: "verified" },
  sourceConnector: "execution",
  sourceRecordId: "evidence:pkg1",
  evidenceRefs: ["ent_ev_pkg123"],
  actor: { type: "host_execution", id: "pkg1", connector: "devin" },
  correlationId: "oc_1",
};

describe("writeCanonicalEntity — governed Neon write contract", () => {
  it("rejects unscoped writes (tenant required)", async () => {
    const { exec } = fakeExec();
    await expect(
      writeCanonicalEntity(exec, { ...baseWrite, tenantId: "" })
    ).rejects.toThrow("canonical_write_tenant_required");
  });

  it("inserts version 1 with audit row for a new entity", async () => {
    const { exec, calls } = fakeExec();
    const res = await writeCanonicalEntity(exec, baseWrite);
    expect(res).toMatchObject({ version: 1, deduplicated: false, canonicalId: "ent_ev_pkg123" });

    const insert = calls.find((c) => c.text.includes("INSERT INTO spine_entities"));
    expect(insert).toBeTruthy();
    // tenant_id is bound, never interpolated — R20 tenant scoping
    expect(insert!.params![2]).toBe("tenant-cz");
    expect(insert!.text).not.toContain("tenant-cz");
    expect(insert!.params![3]).toBe(1); // version 1
    expect(insert!.params![0]).toBe("ent_ev_pkg123");
    const timeline = calls.find((c) => c.text.includes("INSERT INTO spine_timeline"));
    expect(timeline).toBeTruthy();
    expect(timeline!.params![5]).toBe("created");
    expect(calls[0].text).toBe("BEGIN");
    expect(calls[calls.length - 1].text).toBe("COMMIT");
  });

  it("closes the current version and appends v2 for an update", async () => {
    const { exec, calls } = fakeExec({ id: "uuid-old", version: 1, payload: '{"old":true}' });
    const res = await writeCanonicalEntity(exec, baseWrite);
    expect(res.version).toBe(2);
    const close = calls.find((c) => c.text.includes("UPDATE spine_entities"));
    expect(close).toBeTruthy();
    expect(close!.params).toContain("uuid-old");
    const timeline = calls.find((c) => c.text.includes("INSERT INTO spine_timeline"));
    expect(timeline!.params![5]).toBe("updated");
    expect(timeline!.params![6]).toBe("append");
  });

  it("deduplicates identical payloads (idempotent retry, no new version)", async () => {
    const payload = JSON.stringify(baseWrite.payload);
    const { exec, calls } = fakeExec({ id: "uuid-same", version: 3, payload });
    const res = await writeCanonicalEntity(exec, baseWrite);
    expect(res).toMatchObject({ version: 3, deduplicated: true });
    expect(calls.some((c) => c.text.includes("INSERT INTO spine_entities"))).toBe(false);
  });

  it("rolls back on failure", async () => {
    const calls: string[] = [];
    const exec = async (text: string) => {
      calls.push(text);
      if (text.includes("INSERT INTO spine_entities")) throw new Error("boom");
      return { rows: [] as never[] };
    };
    await expect(writeCanonicalEntity(exec, baseWrite)).rejects.toThrow("boom");
    expect(calls[calls.length - 1]).toBe("ROLLBACK");
  });
});

describe("readCanonicalKpiRecords — Projection Engine KPI seam", () => {
  const recorder = (rows: Record<string, unknown>[]) => {
    const calls: { text: string; params?: unknown[] }[] = [];
    const exec = (async (text: string, params?: unknown[]) => {
      calls.push({ text, params });
      return { rows };
    }) as PgExecutor;
    return { exec, calls };
  };
  const grr = {
    kpi_id: "demo-kpi-grr",
    tenant_id: "tenant-a",
    metric_name: "Gross revenue retention",
    metric_key: "grr",
    value: "87.5",
    target_value: 92,
    unit: "%",
    direction: "higher_is_better",
    last_calculated_at: new Date("2026-10-05T00:00:00Z"),
    updated_at: "2026-10-05T00:00:00Z",
  };

  it("maps department slugs and enum names to canonical KPI domains", () => {
    expect(kpiDomainsForDepartment("CUSTOMER_SUCCESS")).toEqual(["customersuccess"]);
    expect(kpiDomainsForDepartment("account-success")).toEqual(["customersuccess"]);
    expect(kpiDomainsForDepartment("PRODUCT_ENGINEERING")).toEqual(["product", "engineering"]);
    for (const d of ["PERSONAL", "constructor", "__proto__", "", null, undefined]) {
      expect(kpiDomainsForDepartment(d)).toEqual([]);
    }
  });

  it("reads tenant- and domain-scoped governed rows only", async () => {
    const { exec, calls } = recorder([grr]);
    const rows = await readCanonicalKpiRecords(exec, { tenant_id: "tenant-a", department: "CUSTOMER_SUCCESS" });
    expect(calls).toHaveLength(1);
    expect(calls[0].text).toContain("FROM spine.kpi_records");
    expect(calls[0].text).toContain("status_lifecycle = 'active'");
    expect(calls[0].text).toContain("visibility_scope");
    expect(calls[0].params).toEqual(["tenant-a", ["customersuccess"]]);
    expect(rows).toEqual([
      expect.objectContaining({
        kpi_id: "demo-kpi-grr",
        metric_key: "grr",
        value: 87.5,
        target_value: 92,
        unit: "%",
        last_calculated_at: "2026-10-05T00:00:00.000Z",
      }),
    ]);
  });

  it("reads nothing without a tenant or a mapped domain", async () => {
    for (const request of [
      { tenant_id: "", department: "CUSTOMER_SUCCESS" },
      { tenant_id: "tenant-a", department: "PERSONAL" },
    ]) {
      const { exec, calls } = recorder([grr]);
      expect(await readCanonicalKpiRecords(exec, request)).toEqual([]);
      expect(calls).toHaveLength(0);
    }
  });

  it("drops rows from another tenant and rows without a numeric value", async () => {
    const { exec } = recorder([
      { ...grr, tenant_id: "tenant-b" },
      { ...grr, kpi_id: "no-value", value: null },
      { ...grr, kpi_id: "nan", value: "n/a" },
    ]);
    expect(await readCanonicalKpiRecords(exec, { tenant_id: "tenant-a", department: "CUSTOMER_SUCCESS" })).toEqual([]);
  });
});
