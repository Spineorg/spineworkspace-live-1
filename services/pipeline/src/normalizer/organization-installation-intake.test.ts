/**
 * Contract: the exact envelope the Gateway builds for an organization
 * installation record (services/gateway installationEnvelope) passes every
 * Pipeline stage and reaches canonical acceptance with the scoped admission
 * identity; an identical redelivery replays that identity.
 */
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { DatabaseSync, type SQLInputValue } from "node:sqlite";
import { URL as NodeURL } from "node:url";
import { afterEach, describe, expect, it, vi, type Mock } from "vitest";
import { installationEnvelope } from "../../../gateway/src/organization-installations";
import { CanonicalSpineWriter, type CanonicalWriteResult } from "../canonical/canonical-writer";
import normalizer, { type Env, type PipelineMessage } from "./index";

const cacheWrite = vi.hoisted(() => vi.fn(async () => {}));
vi.mock("../index", () => ({ writeToEntityCache: cacheWrite }));
vi.mock("../canonical/sql-client", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../canonical/sql-client")>()),
  createCanonicalSql: async () => Object.assign(async () => [], { transaction: async () => [] }),
}));

const STAGES = ["analyze", "classify", "filter", "refine", "extract", "validate", "sanity", "sectorize"];
const BINDING = {
  id: "33333333-3333-4333-8333-333333333333", tenant_id: "tenant-operator", workspace_id: "workspace-a",
  provider_key: "github" as const, installation_id: "424242",
};
const sha = (value: string) => createHash("sha256").update(value).digest("hex");
const sqls: DatabaseSync[] = [];
afterEach(() => {
  vi.restoreAllMocks();
  cacheWrite.mockClear();
  for (const sql of sqls.splice(0)) sql.close();
});

function fixture() {
  const sql = new DatabaseSync(":memory:");
  sqls.push(sql);
  for (const file of ["0003_entity_spine.sql", "0013_domain_data_tenant_id.sql", "0016_workspace_hydration_evidence.sql",
    "0017_pipeline_console.sql", "0018_canonical_cache_handoffs.sql"]) {
    sql.exec(readFileSync(new NodeURL(`../../migrations/${file}`, import.meta.url), "utf8"));
  }
  const db = {
    prepare(query: string) {
      const normalized = query.replace(/\?\d+/g, "?");
      let values: SQLInputValue[] = [];
      const statement = {
        query,
        bind(...args: SQLInputValue[]) { values = args; return statement; },
        async run() { return { success: true, meta: { changes: Number(sql.prepare(normalized).run(...values).changes) } }; },
        async first() { return sql.prepare(normalized).get(...values) ?? null; },
        async all() { return { success: true, results: sql.prepare(normalized).all(...values) }; },
      };
      return statement;
    },
    async batch(statements: { run(): Promise<unknown> }[]) {
      sql.exec("BEGIN");
      try {
        const results = [];
        for (const statement of statements) results.push(await statement.run());
        sql.exec("COMMIT");
        return results;
      } catch (error) {
        sql.exec("ROLLBACK");
        throw error;
      }
    },
  } as unknown as D1Database;
  const env = {
    CACHE_DB: db, CACHE: { put: vi.fn(async () => {}), delete: vi.fn(async () => {}) },
    DATABASE_URL: "postgresql://fixture.invalid/test", ENABLE_SIGNALS: "false",
    // Real Queue bindings resolve a Promise; fire-and-forget fan-outs rely on it.
    PIPELINE_QUEUE: { send: vi.fn(async () => {}) }, DLQ_QUEUE: { send: vi.fn(async () => {}) },
    KNOWLEDGE_QUEUE: { send: vi.fn(async () => {}) }, INTELLIGENCE_QUEUE: { send: vi.fn(async () => {}) },
    ACCELERATOR_QUEUE: { send: vi.fn(async () => {}) },
  } as unknown as Env;
  return { sql, env };
}

/** Delivers a message and every follow-on stage it enqueues, as the queue would. */
async function drive(env: Env, first: PipelineMessage) {
  const stages: string[] = [];
  const pending: PipelineMessage[] = [first];
  const send = env.PIPELINE_QUEUE.send as unknown as Mock;
  while (pending.length) {
    const body = pending.shift()!;
    stages.push(body.stage);
    const before = send.mock.calls.length;
    const item = { id: `delivery-${stages.length}`, attempts: 1, timestamp: new Date(), body, ack: vi.fn(), retry: vi.fn() };
    await normalizer.queue({ queue: "pipeline-process", messages: [item], ackAll: vi.fn(), retryAll: vi.fn() } as never, env);
    expect(item.retry, `${body.stage} retried`).not.toHaveBeenCalled();
    expect(item.ack, `${body.stage} acknowledged`).toHaveBeenCalledOnce();
    pending.push(...send.mock.calls.slice(before).map((call) => call[0] as PipelineMessage));
  }
  return stages;
}

function acceptCanonically() {
  return vi.spyOn(CanonicalSpineWriter.prototype, "write").mockImplementation(async (record, options) => ({
    success: true, canonical_id: `canonical:${String((record as { source_id?: string }).source_id)}`, entity_type: "Repository",
    version: 1, relationships_created: 0, neon_written: true, d1_written: false,
    input_event_id: options?.inputEvent?.id, intake_receipt_verified: true, input_event_replayed: false,
    canonical_committed_at: "2026-11-12T10:00:00.000Z", canonical_data: { name: "accepted" },
  }) as CanonicalWriteResult);
}

const RECORDS = [
  { entityType: "repository", sourceId: "1", name: "alpha", observedAt: "2026-11-09T08:00:00.000Z",
    data: { full_name: "example-org/alpha", language: "TypeScript", stars: 1, open_issues: 2, url: "https://github.com/example-org/alpha",
      default_branch: "main", status: "active", last_activity: "2026-11-10T08:00:00Z" } },
  { entityType: "task", sourceId: "11", name: "Fix login", observedAt: "2026-11-11T09:00:00.000Z",
    data: { number: 1, status: "open", labels: ["bug"], blocked_by: null, assignee: null, url: "https://github.com/example-org/alpha/issues/1", due_date: null, created_at: "2026-11-01T00:00:00Z" } },
  { entityType: "pull_request", sourceId: "21", name: "Add sign-in", observedAt: "2026-11-11T10:00:00.000Z",
    data: { number: 2, status: "open", author: "dev", base_branch: "main", head_branch: "feature", url: "https://github.com/example-org/alpha/pull/2", created_at: "2026-11-02T00:00:00Z" } },
];

describe("organization installation records in Pipeline", () => {
  it.each(RECORDS)("admits a GitHub $entityType through every stage to canonical acceptance", async (record) => {
    const { sql, env } = fixture();
    const write = acceptCanonically();
    const envelope = await installationEnvelope(BINDING, record) as unknown as PipelineMessage;
    expect(await drive(env, structuredClone(envelope))).toEqual(STAGES);
    expect(write).toHaveBeenCalledOnce();
    const [canonical, options] = write.mock.calls[0];
    const envelopeHash = sha(JSON.stringify(envelope));
    expect(options?.inputEvent).toEqual({
      id: sha(JSON.stringify([BINDING.tenant_id, BINDING.workspace_id, envelope.metadata.trace_id, envelopeHash])),
      hash: envelopeHash,
      workspaceId: BINDING.workspace_id,
    });
    expect(canonical).toMatchObject({ tenant_id: BINDING.tenant_id, source_id: record.sourceId });
    expect(sql.prepare("SELECT tenant_id, workspace_id, envelope_hash FROM pipeline_intake_receipts").all())
      .toEqual([{ tenant_id: BINDING.tenant_id, workspace_id: BINDING.workspace_id, envelope_hash: envelopeHash }]);
    expect(env.DLQ_QUEUE.send).not.toHaveBeenCalled();
    expect(cacheWrite).toHaveBeenCalledOnce();
  });

  it("replays the same admitted event when unchanged content is delivered again", async () => {
    const { sql, env } = fixture();
    const write = acceptCanonically();
    const envelope = await installationEnvelope(BINDING, RECORDS[0]) as unknown as PipelineMessage;
    await drive(env, structuredClone(envelope));
    await drive(env, structuredClone(await installationEnvelope(BINDING, RECORDS[0]) as unknown as PipelineMessage));
    expect(write).toHaveBeenCalledTimes(2);
    expect(write.mock.calls[1][1]?.inputEvent).toEqual(write.mock.calls[0][1]?.inputEvent);
    expect(sql.prepare("SELECT COUNT(*) AS n FROM pipeline_intake_receipts").get()).toEqual({ n: 1 });
    // Changed content is a distinct observation with its own admitted event.
    await drive(env, await installationEnvelope(BINDING, { ...RECORDS[0], data: { ...RECORDS[0].data, stars: 2 } }) as unknown as PipelineMessage);
    expect(write.mock.calls[2][1]?.inputEvent?.id).not.toBe(write.mock.calls[0][1]?.inputEvent?.id);
    expect(sql.prepare("SELECT COUNT(*) AS n FROM pipeline_intake_receipts").get()).toEqual({ n: 2 });
  });
});
