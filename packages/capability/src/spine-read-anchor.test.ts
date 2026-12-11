import { describe, expect, it } from "vitest";
import { D1SpineCacheLookup } from "./d1-stores";
import type { D1Like, D1StatementLike } from "./d1-stores";
import { SPINE_READ_ENTITY_COVERAGE, stampSpineReadAnchors } from "./spine-read-anchor";

interface AnchorRow {
  tenant_id: string;
  workspace_id: string;
  capability_id: string;
  materialized_at: string;
  complete: number;
  producer: string;
}

interface IssuedStatement {
  sql: string;
  binds: unknown[];
}

/**
 * Fake D1 over the spine_read_cache anchor contract: INSERT ... ON CONFLICT
 * upserts into a row map (emulating the MAX(complete) conflict rule), and the
 * lookup SELECT reads rows back. Enough to prove producer and consumer agree.
 */
class AnchorD1 implements D1Like {
  readonly rows = new Map<string, AnchorRow>();
  readonly issued: IssuedStatement[] = [];

  prepare(query: string): D1StatementLike {
    const issued: IssuedStatement = { sql: query, binds: [] };
    this.issued.push(issued);
    const store = this.rows;
    return {
      bind(...values: unknown[]) {
        issued.binds = values;
        return this;
      },
      async run() {
        const [tenant_id, workspace_id, capability_id, materialized_at, complete, producer] =
          issued.binds as [string, string, string, string, number, string];
        const key = `${tenant_id}/${workspace_id}/${capability_id}`;
        const existing = store.get(key);
        store.set(key, {
          tenant_id,
          workspace_id,
          capability_id,
          materialized_at,
          complete: Math.max(existing?.complete ?? 0, complete),
          producer,
        });
        return { success: true };
      },
      async first<T>(): Promise<T | null> {
        const [tenant_id, workspace_id, capability_id] = issued.binds as [string, string, string];
        return (store.get(`${tenant_id}/${workspace_id}/${capability_id}`) ?? null) as T | null;
      },
      async all<T>() {
        const [tenant_id, workspace_id] = issued.binds as [string, string];
        return {
          results: [...store.values()].filter(
            (r) => r.tenant_id === tenant_id && r.workspace_id === workspace_id
          ) as T[],
        };
      },
    };
  }
}

describe("stampSpineReadAnchors", () => {
  it("stamps a fresh, complete anchor for a covered entity type", async () => {
    const db = new AnchorD1();
    const result = await stampSpineReadAnchors(db, {
      tenantId: "t1",
      entityTypes: ["account"],
      complete: true,
      producer: "loader:connector-sync",
    });
    expect(result.stamped).toEqual(["crm.account.read"]);
    const row = db.rows.get("t1//crm.account.read");
    expect(row).toBeTruthy();
    expect(row!.complete).toBe(1);
    expect(row!.producer).toBe("loader:connector-sync");
    expect(Number.isFinite(Date.parse(row!.materialized_at))).toBe(true);
  });

  it("stamps partial evidence when the pass did not complete", async () => {
    const db = new AnchorD1();
    await stampSpineReadAnchors(db, {
      tenantId: "t1",
      entityTypes: ["ticket"],
      complete: false,
      producer: "loader:creamy",
    });
    const row = db.rows.get("t1//support.ticket.read");
    expect(row).toBeTruthy();
    expect(row!.complete).toBe(0);
  });

  it("a later partial pass refreshes freshness but cannot revoke completeness", async () => {
    const db = new AnchorD1();
    await stampSpineReadAnchors(db, {
      tenantId: "t1",
      entityTypes: ["account"],
      complete: true,
      producer: "loader:connector-sync",
      materializedAt: "2026-01-01T00:00:00.000Z",
    });
    await stampSpineReadAnchors(db, {
      tenantId: "t1",
      entityTypes: ["account"],
      complete: false,
      producer: "loader:connector-sync",
      materializedAt: "2026-01-02T00:00:00.000Z",
    });
    const row = db.rows.get("t1//crm.account.read");
    expect(row!.complete).toBe(1);
    expect(row!.materialized_at).toBe("2026-01-02T00:00:00.000Z");
  });

  it("deduplicates capability ids across aliased entity types", async () => {
    const db = new AnchorD1();
    const result = await stampSpineReadAnchors(db, {
      tenantId: "t1",
      entityTypes: ["deal", "opportunity"],
      complete: true,
      producer: "loader:creamy",
    });
    expect(result.stamped).toEqual(["crm.opportunity.read"]);
  });

  it("stamps nothing for entity types outside the coverage contract", async () => {
    const db = new AnchorD1();
    const result = await stampSpineReadAnchors(db, {
      tenantId: "t1",
      entityTypes: ["repository", "pull_request"],
      complete: true,
      producer: "loader:connector-sync",
    });
    expect(result.stamped).toEqual([]);
    expect(db.issued).toHaveLength(0);
  });

  it("honours an explicit workspace scope instead of fabricating one", async () => {
    const db = new AnchorD1();
    await stampSpineReadAnchors(db, {
      tenantId: "t1",
      workspaceId: "ws-9",
      entityTypes: ["task"],
      complete: true,
      producer: "loader:connector-sync",
    });
    expect(db.rows.get("t1/ws-9/crm.task.read")).toBeTruthy();
    expect(db.rows.get("t1//crm.task.read")).toBeUndefined();
  });
});

describe("spine_read_cache producer/consumer agreement", () => {
  it("a stamped fresh+complete anchor resolves through D1SpineCacheLookup", async () => {
    const db = new AnchorD1();
    await stampSpineReadAnchors(db, {
      tenantId: "t1",
      entityTypes: ["account"],
      complete: true,
      producer: "loader:connector-sync",
    });
    const descriptor = await new D1SpineCacheLookup(db).resolveRead({
      tenantId: "t1",
      workspaceId: "",
      capabilityId: "crm.account.read",
    });
    expect(descriptor).not.toBeNull();
    expect(descriptor!.complete).toBe(true);
    expect(descriptor!.handlerRef).toBe("spine:cache:crm.account.read");
    expect(Number.isFinite(Date.parse(descriptor!.asOf))).toBe(true);
  });

  it("a partial anchor does not resolve as complete", async () => {
    const db = new AnchorD1();
    await stampSpineReadAnchors(db, {
      tenantId: "t1",
      entityTypes: ["deal"],
      complete: false,
      producer: "loader:connector-sync",
    });
    const descriptor = await new D1SpineCacheLookup(db).resolveRead({
      tenantId: "t1",
      workspaceId: "",
      capabilityId: "crm.opportunity.read",
    });
    expect(descriptor).not.toBeNull();
    expect(descriptor!.complete).toBe(false);
  });

  it("anchors stay tenant/workspace isolated", async () => {
    const db = new AnchorD1();
    await stampSpineReadAnchors(db, {
      tenantId: "t1",
      entityTypes: ["account"],
      complete: true,
      producer: "loader:connector-sync",
    });
    const lookup = new D1SpineCacheLookup(db);
    expect(
      await lookup.resolveRead({ tenantId: "t2", workspaceId: "", capabilityId: "crm.account.read" })
    ).toBeNull();
    expect(
      await lookup.resolveRead({
        tenantId: "t1",
        workspaceId: "ws-other",
        capabilityId: "crm.account.read",
      })
    ).toBeNull();
    expect(
      await lookup.resolveRead({
        tenantId: "t1",
        workspaceId: "",
        capabilityId: "support.ticket.read",
      })
    ).toBeNull();
  });
});

describe("coverage contract", () => {
  it("only maps entity types to declared spine read capabilities", () => {
    const targets = new Set(Object.values(SPINE_READ_ENTITY_COVERAGE).flat());
    for (const capabilityId of targets) {
      expect(capabilityId).toMatch(/^(crm|support|email)\..+\.read$/);
    }
  });
});
