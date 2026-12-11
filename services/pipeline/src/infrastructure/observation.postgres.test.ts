import { readFileSync } from "node:fs";
import { URL as NodeURL } from "node:url";
import { Client } from "pg";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { CanonicalSpineWriter, type NeonSqlFunction } from "../canonical/canonical-writer";
import { readContextGraph } from "../context-graph";
import { persistInfrastructureObservation, type InfrastructureObservation } from "./observation";

// Opt-in disposable loopback fixture only. Never use DATABASE_URL or bindings.
const databaseUrl = process.env.SPINE_LOCAL_INFRA_TEST_DATABASE_URL;
if (process.env.SPINE_LOCAL_INFRA_TEST_REQUIRED === "true" && !databaseUrl)
  throw new Error("Owned local infrastructure PostgreSQL fixture is required");
const suite = databaseUrl ? describe : describe.skip;
const migration = (name: string) =>
  readFileSync(new NodeURL(`../../../../sql-migrations/${name}`, import.meta.url), "utf8");
function table(sql: string, name: string): string {
  const start = sql.indexOf(`CREATE TABLE IF NOT EXISTS ${name} (`);
  const end = sql.indexOf("\n);", start);
  if (start < 0 || end < start) throw new Error(`Missing actual schema ${name}`);
  return sql.slice(start, end + 3);
}
function storedFunction(sql: string, name: string): string {
  const start = sql.indexOf(`CREATE OR REPLACE FUNCTION ${name}(`);
  const end = sql.indexOf("\n$$;", start);
  if (start < 0 || end < start) throw new Error(`Missing actual function ${name}`);
  return sql.slice(start, end + 4);
}

const TENANT = "tenant-internal";
const WORKSPACE = "workspace-engineering";
const scope = { tenantId: TENANT, workspaceId: WORKSPACE, principalId: "operator-fixture" };
const observation = (
  overrides: Partial<InfrastructureObservation> = {}
): InfrastructureObservation => ({
  tenantId: TENANT,
  provider: "cloudflare",
  observedAt: "2026-12-02T11:35:52.438Z",
  evidenceRef: "cloudflare:deployment:3b26d866-5d8a-4c62-9471-ea356ae8d8fa",
  resource: { kind: "worker", externalId: "spineworkspace-hermes", name: "Spine Hermes runtime" },
  deployment: {
    id: "3b26d866-5d8a-4c62-9471-ea356ae8d8fa",
    versionId: "c5495e39",
    deployedAt: "2026-12-02T11:06:08.284Z",
    percentage: 100,
  },
  dependencies: [
    { kind: "service", externalId: "spineworkspace-pipeline" },
    { kind: "service", externalId: "spineworkspace-govern" },
  ],
  attributes: { bindingCount: 18, secretBindingCount: 2, metadataReadback: true },
  ...overrides,
});

suite("infrastructure observation → canonical write → context graph readback", () => {
  let admin: Client;
  let sql: NeonSqlFunction;
  const writer = () => new CanonicalSpineWriter(sql);
  const counts = async () =>
    (
      await admin.query(`SELECT
        (SELECT count(*)::integer FROM public.spine_entities) AS canonical,
        (SELECT count(*)::integer FROM public.spine_relationships) AS relationships,
        (SELECT count(*)::integer FROM spine.canonical_intake_events) AS receipts`)
    ).rows[0];

  beforeAll(async () => {
    const target = new NodeURL(databaseUrl!);
    if (
      !["postgres:", "postgresql:"].includes(target.protocol) ||
      target.hostname !== "127.0.0.1" ||
      target.pathname !== "/infrastructure_review" ||
      target.search ||
      target.username !== "postgres" ||
      target.password ||
      process.env.SPINE_LOCAL_INFRA_TEST_OWNED !== "true"
    )
      throw new Error("An owned disposable loopback infrastructure_review database is required");
    admin = new Client({ connectionString: databaseUrl, statement_timeout: 5000 });
    await admin.connect();
    const canonical = migration("080_canonical_spine_entities.sql");
    const projection = migration("081_neon_workbench_spine_v1.sql");
    await admin.query("CREATE SCHEMA IF NOT EXISTS platform; CREATE SCHEMA IF NOT EXISTS spine");
    for (const name of ["spine_entities", "spine_timeline", "spine_relationships"])
      await admin.query(table(canonical, name));
    await admin.query(migration("089_spine_canonical_fields_column.sql"));
    for (const name of ["platform.tenants", "spine.entities", "spine.events"])
      await admin.query(table(projection, name));
    const unique = projection.match(
      /CREATE UNIQUE INDEX IF NOT EXISTS entities_one_current_version_idx[\s\S]*?;/
    )?.[0];
    if (!unique) throw new Error("Missing retained current projection fence");
    await admin.query(unique);
    await admin.query(migration("106_spine_entities_allow_account_opportunity.sql"));
    await admin.query(storedFunction(projection, "spine.record_event"));
    await admin.query(storedFunction(projection, "spine.write_entity"));
    await admin.query(migration("113_canonical_intake_event_receipts.sql"));
    sql = async (strings, ...values) => {
      const client = new Client({
        connectionString: databaseUrl,
        connectionTimeoutMillis: 5000,
        statement_timeout: 5000,
      });
      try {
        await client.connect();
        const query = strings
          .map((part, i) => part + (i < values.length ? `$${i + 1}` : ""))
          .join("");
        return (await client.query(query, values)).rows;
      } finally {
        await client.end();
      }
    };
  });

  beforeEach(async () => {
    await admin.query(
      "TRUNCATE spine.canonical_intake_events, public.spine_entities, public.spine_timeline, public.spine_relationships, spine.entities, spine.events, platform.tenants CASCADE"
    );
    await admin.query(
      "INSERT INTO platform.tenants(id, canonical_id, name, slug) VALUES ('tenant-internal','tenant:internal','Internal','internal'), ('tenant-other','tenant:other','Other','other')"
    );
  });

  afterAll(async () => {
    await admin?.end();
  });

  const persist = (input: InfrastructureObservation) =>
    persistInfrastructureObservation(writer(), input, WORKSPACE);

  it("admits Worker and dependency Assets, and the graph reads the edges back", async () => {
    const translation = await persist(observation());
    expect(translation).toEqual({
      versions: {
        "infra:cloudflare:worker:spineworkspace-hermes": 1,
        "infra:cloudflare:service:spineworkspace-pipeline": 1,
        "infra:cloudflare:service:spineworkspace-govern": 1,
      },
      replayed: [],
      edgesInserted: 2,
    });
    expect(await counts()).toEqual({ canonical: 3, relationships: 2, receipts: 3 });

    const graph = await readContextGraph(sql, scope);
    expect(graph.nodes).toHaveLength(3);
    expect(graph.nodes.every((node) => node.type === "Asset")).toBe(true);
    expect(graph.nodes.map((node) => node.label).sort()).toEqual([
      "Spine Hermes runtime",
      "spineworkspace-govern",
      "spineworkspace-pipeline",
    ]);
    expect(graph.edges).toHaveLength(2);
    expect(graph.edges.every((edge) => edge.relation === "depends_on")).toBe(true);
    const subject = graph.nodes.find((node) => node.label === "Spine Hermes runtime")!;
    expect(subject.source).toBe("cloudflare");
    expect(subject.evidenceRef).toMatch(/^intake:[a-f0-9]{64}$/);
    expect(subject.label).toBe("Spine Hermes runtime");
  });

  it("replays the same readback without duplicating nodes, edges or receipts", async () => {
    await persist(observation());
    const before = await counts();
    const replay = await persist(observation());
    expect(replay.edgesInserted).toBe(0);
    expect(replay.replayed).toHaveLength(3);
    expect(await counts()).toEqual(before);
    const versions = await admin.query(
      "SELECT version FROM public.spine_entities WHERE valid_until IS NULL ORDER BY version"
    );
    expect(versions.rows).toEqual([{ version: 1 }, { version: 1 }, { version: 1 }]);
    expect((await readContextGraph(sql, scope)).nodes).toHaveLength(3);
  });

  it("versions the Worker on a new deployment while the graph keeps one current node", async () => {
    await persist(observation());
    await persist(
      observation({
        observedAt: "2026-12-02T12:00:00.000Z",
        evidenceRef: "cloudflare:deployment:next",
        deployment: {
          id: "next",
          versionId: "d0000000",
          deployedAt: "2026-12-02T12:00:00.000Z",
          percentage: 100,
        },
      })
    );
    const current = await admin.query(
      "SELECT version, name FROM public.spine_entities WHERE valid_until IS NULL AND name = 'Spine Hermes runtime'"
    );
    expect(current.rows).toEqual([{ version: 2, name: "Spine Hermes runtime" }]);
    const graph = await readContextGraph(sql, scope);
    expect(graph.nodes).toHaveLength(3);
    expect(graph.edges).toHaveLength(2);
    const payload = await admin.query(
      "SELECT payload FROM public.spine_entities WHERE valid_until IS NULL AND name = 'Spine Hermes runtime'"
    );
    expect(JSON.parse(payload.rows[0].payload)).toMatchObject({
      deployment: { versionId: "d0000000" },
      bindingCount: 18,
    });
  });

  it("does not leak one tenant's infrastructure into another tenant's graph", async () => {
    await persist(observation());
    const foreign = await readContextGraph(sql, { ...scope, tenantId: "tenant-other" });
    expect(foreign.nodes).toEqual([]);
    expect(foreign.edges).toEqual([]);
  });
});