import { describe, expect, it, vi } from "vitest";
import { EntityAssembler } from "../../../../packages/projection-engine/src/assemblers/entity-assembler";
import type { NeonSqlFunction } from "../canonical/canonical-writer";
import worker, { writeSectorizedCanonical, type PipelineMessage } from "./index";
import loader from "../../../loader/src/index";
import { HubSpotConnector } from "../../../../packages/connectors/src/crm/hubspot";

vi.mock("@neondatabase/serverless", () => ({
  neon: () => {
    const handler = () => Promise.resolve([]);
    (handler as { transaction?: unknown }).transaction = async (queries: unknown[]) => {
      for (const query of queries) await query;
      return [];
    };
    return handler;
  },
}));

/**
 * Sectorize's canonical write is the ingestion seam the canvas reads.
 * Neon is stubbed. The D1 cache is the same object the assembler queries.
 */

type SpineRow = {
  id: string;
  canonical_id: string;
  entity_type: string;
  tenant_id: string;
  name: string | null;
  status: string | null;
  payload: string;
  source_connector: string | null;
  source_record_id: string | null;
  evidence_refs: string;
  valid_until: string | null;
  created_at: string;
  updated_at: string;
};

const CANONICAL_COLUMNS = [
  "id",
  "canonical_id",
  "entity_type",
  "tenant_id",
  "version",
  "name",
  "status",
  "payload",
  "source_connector",
  "source_record_id",
  "evidence_refs",
  "valid_from",
  "valid_until",
  "created_at",
  "updated_at",
].map((name) => ({ name }));

function neonStub(): NeonSqlFunction {
  const handler: NeonSqlFunction = (strings: TemplateStringsArray) => {
    const query = strings.join("?").trim().toUpperCase();
    if (query.startsWith("SELECT")) return Promise.resolve([]);
    return Promise.resolve([]);
  };
  handler.transaction = async (queries: unknown[]) => {
    for (const query of queries) await query;
    return [];
  };
  return handler;
}

function cacheDb(rows: SpineRow[]) {
  return {
    prepare(sql: string) {
      let params: unknown[] = [];
      const api = {
        bind(...args: unknown[]) {
          params = args;
          return api;
        },
        async run() {
          if (sql.includes("INSERT INTO spine_entities")) {
            const [
              id,
              canonicalId,
              entityType,
              tenantId,
              ,
              name,
              status,
              ,
              ,
              ,
              ,
              ,
              payload,
              sourceConnector,
              sourceRecordId,
              evidence,
              ,
              validUntil,
              createdAt,
              updatedAt,
            ] = params;
            rows.push({
              id: String(id),
              canonical_id: String(canonicalId),
              entity_type: String(entityType),
              tenant_id: String(tenantId),
              name: name == null ? null : String(name),
              status: status == null ? null : String(status),
              payload: String(payload),
              source_connector: sourceConnector == null ? null : String(sourceConnector),
              source_record_id: sourceRecordId == null ? null : String(sourceRecordId),
              evidence_refs: String(evidence ?? "[]"),
              valid_until: validUntil == null ? null : String(validUntil),
              created_at: String(createdAt),
              updated_at: String(updatedAt),
            });
          }
          if (sql.includes("UPDATE spine_entities SET valid_until")) {
            const id = params[2];
            const row = rows.find((candidate) => candidate.id === id);
            if (row) row.valid_until = String(params[0]);
          }
          return { meta: { changes: 1 } };
        },
        async first() {
          if (!sql.includes("spine_entities")) return null;
          const [canonicalId, tenantId] = params;
          return (
            rows.find(
              (row) =>
                row.canonical_id === canonicalId &&
                row.tenant_id === tenantId &&
                row.valid_until == null
            ) ?? null
          );
        },
        async all() {
          if (sql.includes("PRAGMA")) return { results: CANONICAL_COLUMNS };
          if (!sql.includes("spine_entities")) return { results: [] };
          const tenantId = params[0];
          const limit = params[params.length - 1];
          const types = new Set(params.slice(1, -1).map((value) => String(value)));
          const matched = rows.filter(
            (row) =>
              row.tenant_id === tenantId &&
              row.valid_until == null &&
              types.has(row.entity_type.toLowerCase())
          );
          const cap = typeof limit === "number" ? limit : matched.length;
          return {
            results: matched.slice(0, cap).map((row) => ({
              ...row,
              source_tool: row.source_connector,
              source_id: row.source_record_id,
            })),
          };
        },
      };
      return api;
    },
  };
}

describe("sectorize canonical write → canvas read", () => {
  it("stores the tenant account the assembler returns, and omits other tenants", async () => {
    const rows: SpineRow[] = [
      {
        id: "other-row",
        canonical_id: "canon-other",
        entity_type: "Account",
        tenant_id: "tenant-other",
        name: "Other Co",
        status: "active",
        payload: JSON.stringify({ Name: "Other Co" }),
        source_connector: "hubspot",
        source_record_id: "hs-9",
        evidence_refs: "[]",
        valid_until: null,
        created_at: "2020-01-01T00:00:00.000Z",
        updated_at: "2020-01-01T00:00:00.000Z",
      },
    ];
    const db = cacheDb(rows);

    const written = await writeSectorizedCanonical(
      {
        tenantId: "tenant-from-principal",
        entityType: "account",
        spineId: "001xx",
        payload: { Name: "Acme Corp", id: "001xx", Industry: "Technology" },
        source: "salesforce",
        extractedAt: "2026-10-10T00:00:00.000Z",
        version: 1,
        traceId: "trace-sectorize-canvas",
      },
      neonStub(),
      db as unknown as D1Database
    );

    expect(written.success).toBe(true);
    expect(written.d1_written).toBe(true);
    expect(written.entity_type).toBe("Account");

    const assembler = new EntityAssembler({ DB: db });
    const entities = await assembler.assemble({
      tenant_id: "tenant-from-principal",
      department: "account-success",
    } as never);

    expect(assembler.lastReadPath).toBe("d1");
    expect(entities).toHaveLength(1);
    expect(entities[0]).toMatchObject({
      id: written.canonical_id,
      entity_type: "Account",
      tenant_id: "tenant-from-principal",
      name: "Acme Corp",
      source_tool: "salesforce",
      source_id: "001xx",
    });
    expect(entities.some((entity: { name: string }) => entity.name === "Other Co")).toBe(false);
  });

  it("runs the sectorize queue stage into that same cache", async () => {
    const rows: SpineRow[] = [];
    const db = cacheDb(rows);
    const acked: string[] = [];
    const retried: string[] = [];
    const intelligence: unknown[] = [];
    const accelerator: unknown[] = [];
    const queue = (bucket: unknown[]) => ({
      async send(body: unknown) {
        bucket.push(body);
      },
    });

    await worker.queue(
      {
        messages: [
          {
            body: {
              stage: "sectorize",
              tenant_id: "tenant-from-principal",
              source: "salesforce",
              source_type: "crm",
              payload: {
                _entity_type: "account",
                _sanity_passed: true,
                Name: "Acme Corp",
                id: "001xx",
              },
              metadata: {
                trace_id: "trace-sectorize-queue",
                attempt: 0,
                received_at: "2026-10-10T00:00:00.000Z",
                extracted_at: "2026-10-10T00:00:00.000Z",
              },
            },
            ack() {
              acked.push("ack");
            },
            retry() {
              retried.push("retry");
            },
          },
        ],
      } as never,
      {
        CACHE_DB: db,
        CACHE: { async put() {} },
        CANONICAL_SPINE_DB: db,
        DATABASE_URL: "postgres://fixture.invalid/spine",
        ENABLE_SIGNALS: "false",
        INTELLIGENCE_QUEUE: queue(intelligence),
        ACCELERATOR_QUEUE: queue(accelerator),
      } as never
    );

    expect(retried).toEqual([]);
    expect(acked).toEqual(["ack"]);
    expect(intelligence).toHaveLength(1);
    expect(accelerator).toHaveLength(1);

    const assembler = new EntityAssembler({ DB: db });
    const entities = await assembler.assemble({
      tenant_id: "tenant-from-principal",
      department: "sales",
    } as never);

    expect(assembler.lastReadPath).toBe("d1");
    expect(entities).toHaveLength(1);
    expect(entities[0]).toMatchObject({
      entity_type: "Account",
      tenant_id: "tenant-from-principal",
      name: "Acme Corp",
      source_tool: "salesforce",
      source_id: "001xx",
    });
  });

  it("materializes HubSpot company fields and source identity from the bound Loader message", async () => {
    const rows: SpineRow[] = [];
    const db = cacheDb(rows);
    const queue: PipelineMessage[] = [];
    const put = vi.fn();
    const send = async (message: PipelineMessage) => { queue.push(message); };
    const broker = vi.fn(async () => Response.json({
      connection_id: "tenant-from-principal", provider_config_key: "hubspot",
      credentials: { access_token: "synthetic-provider-credential" },
    }));
    const source = vi.spyOn(HubSpotConnector.prototype, "getCompanies").mockResolvedValue({
      results: [{ id: "71021", properties: { name: "Fixture Co", domain: "fixture.example", industry: "Manufacturing", city: "Pune" } }],
    });
    vi.stubGlobal("fetch", broker);
    try {
      const response = await loader.fetch(new Request("https://loader.test/api/v1/connector/sync/hubspot/account", {
        method: "POST",
        headers: { "content-type": "application/json", "x-tenant-id": "tenant-from-principal" },
        body: JSON.stringify({ connection_id: "nango:hubspot:tenant-from-principal", workspace_id: "workspace-a", phase: "creamy" }),
      }), {
        EDGE_DB: { prepare: () => ({ bind: () => ({ first: async () => ({ id: "nango:hubspot:tenant-from-principal" }) }) }) },
        NANGO_SECRET_KEY: "synthetic-broker-credential",
        NANGO_BASE_URL: "https://broker.fixture",
        PIPELINE_QUEUE: { send },
      } as unknown as Parameters<typeof loader.fetch>[1]);
      expect(response.status).toBe(200);
      expect(source).toHaveBeenCalledOnce();
      expect(queue[0]).toMatchObject({ stage: "analyze", source_type: "connector_sync", payload: { _source_id: "71021" } });

      const env = {
        CACHE_DB: db,
        CACHE: { put },
        CANONICAL_SPINE_DB: db,
        DATABASE_URL: "postgres://fixture.invalid/spine",
        ENABLE_SIGNALS: "false",
        PIPELINE_QUEUE: { send },
        INTELLIGENCE_QUEUE: { async send() {} },
        ACCELERATOR_QUEUE: { async send() {} },
      } as unknown as Parameters<typeof worker.queue>[1];
      const ack = vi.fn();
      const retry = vi.fn();
      for (let stage = 0; stage < 8 && queue.length; stage++) {
        const body = queue.shift()!;
        await worker.queue({ messages: [{ body, ack, retry }] } as unknown as Parameters<typeof worker.queue>[0], env);
      }
      expect(queue).toHaveLength(0);
      expect(retry).not.toHaveBeenCalled();
      expect(ack).toHaveBeenCalledTimes(8);
      expect(rows).toHaveLength(1);
      expect(rows[0]).toMatchObject({ tenant_id: "tenant-from-principal", source_connector: "hubspot", source_record_id: "71021" });
      expect(JSON.parse(rows[0].payload)).toMatchObject({
        external_id: "71021", website: "fixture.example", industry_vertical: "Manufacturing",
      });
      expect(put).toHaveBeenCalledWith(
        "entity:tenant-from-principal:account:hubspot:account:tenant-from-principal:71021",
        expect.stringContaining('"source_id":"71021"'),
        { expirationTtl: 300 }
      );
      const assembler = new EntityAssembler({ DB: db });
      const entities = await assembler.assemble({ tenant_id: "tenant-from-principal", department: "sales" } as never);
      expect(entities).toMatchObject([{ name: "Fixture Co", source_tool: "hubspot", source_id: "71021" }]);
      expect(await assembler.assemble({ tenant_id: "tenant-other", department: "sales" } as never)).toEqual([]);
    } finally {
      vi.unstubAllGlobals();
      source.mockRestore();
    }
  });

  it("advances a Salesforce account from analyze through sectorize", async () => {
    const rows: SpineRow[] = [];
    const db = cacheDb(rows);
    const pending: Array<Record<string, unknown>> = [];
    const retried: string[] = [];
    const queue = (bucket: unknown[]) => ({
      async send(body: unknown) {
        bucket.push(body);
      },
    });
    const env = {
      CACHE_DB: db,
      CACHE: { async put() {} },
      CANONICAL_SPINE_DB: db,
      DATABASE_URL: "postgres://fixture.invalid/spine",
      ENABLE_SIGNALS: "false",
      PIPELINE_QUEUE: {
        async send(body: Record<string, unknown>) {
          pending.push(body);
        },
      },
      INTELLIGENCE_QUEUE: queue([]),
      ACCELERATOR_QUEUE: queue([]),
    };

    let message: Record<string, unknown> | undefined = {
      stage: "analyze",
      tenant_id: "tenant-from-principal",
      source: "salesforce",
      source_type: "crm",
      payload: {
        attributes: { type: "Account" },
        Name: "Acme Corp",
        Id: "001xx",
      },
      metadata: {
        trace_id: "trace-analyze-to-sectorize",
        attempt: 0,
        received_at: "2026-10-10T00:00:00.000Z",
        extracted_at: "2026-10-10T00:00:00.000Z",
      },
    };

    const seenStages: string[] = [];
    for (let step = 0; step < 9 && message; step++) {
      seenStages.push(String(message.stage));
      pending.length = 0;
      await worker.queue(
        {
          messages: [
            {
              body: message,
              ack() {},
              retry() {
                retried.push(String(message?.stage));
              },
            },
          ],
        } as never,
        env as never
      );
      message = pending[0];
    }

    expect(retried).toEqual([]);
    expect(seenStages).toEqual([
      "analyze",
      "classify",
      "filter",
      "refine",
      "extract",
      "validate",
      "sanity",
      "sectorize",
    ]);
    expect(pending).toEqual([]);

    const assembler = new EntityAssembler({ DB: db });
    const entities = await assembler.assemble({
      tenant_id: "tenant-from-principal",
      department: "sales",
    } as never);

    expect(entities).toHaveLength(1);
    expect(entities[0]).toMatchObject({
      entity_type: "Account",
      tenant_id: "tenant-from-principal",
      name: "Acme Corp",
      source_tool: "salesforce",
      source_id: "001xx",
    });
  });
});
