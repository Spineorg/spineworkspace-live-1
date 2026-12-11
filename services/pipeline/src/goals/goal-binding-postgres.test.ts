import { readFileSync } from "node:fs";
import { URL as NodeURL } from "node:url";
import { Client } from "pg";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { evaluateGoalsForCanonicalKpi } from "./goal-evaluation-from-kpi";
import {
  ingestGoalRemeasurementRequest,
  processGoalRemeasurementOutboxRow,
  drainGoalRemeasurementOutbox,
} from "./goal-remeasurement-processor";

const databaseUrl = process.env.SPINE_LOCAL_GOALS_TEST_DATABASE_URL;
const required = process.env.SPINE_LOCAL_STORAGE_TEST_REQUIRED === "true";
const localSuite = databaseUrl || required ? describe : describe.skip;

localSuite("goal binding and immutable observation provenance (local PostgreSQL)", () => {
  let client: Client;
  const sql = async (strings: TemplateStringsArray, ...values: unknown[]) => {
    const query = strings.reduce(
      (text, part, index) => text + (index ? `$${index}` : "") + part,
      ""
    );
    return (await client.query(query, values)).rows;
  };
  const kpi = {
    kpi_id: "kpi-a",
    tenant_id: "tenant-a",
    domain: "sales",
    metric_name: "Revenue",
    metric_key: "revenue",
    value: 50,
    unit: "usd",
    period: "month",
    entity_type: "account",
    entity_id: "account-a",
    source_system: "fixture-crm",
    source_record_id: "source-a",
    last_calculated_at: "2026-10-28T00:00:00Z",
    evidence_refs: ["evidence-a"],
  };

  beforeAll(async () => {
    if (!databaseUrl) throw new Error("Required local PostgreSQL test URL is missing");
    const target = new NodeURL(databaseUrl);
    if (
      !["postgres:", "postgresql:"].includes(target.protocol) ||
      target.hostname !== "127.0.0.1" ||
      target.username !== "postgres" ||
      target.password !== "" ||
      target.search !== "" ||
      target.hash !== "" ||
      target.pathname !== "/goals_review" ||
      process.env.SPINE_LOCAL_STORAGE_TEST_OWNED !== "true"
    )
      throw new Error("Disposable owned local goals_review database required");
    client = new Client({ connectionString: databaseUrl, connectionTimeoutMillis: 5000 });
    await client.connect();
    await client.query(
      "CREATE SCHEMA IF NOT EXISTS platform; CREATE SCHEMA IF NOT EXISTS spine; CREATE TABLE IF NOT EXISTS platform.tenants(id TEXT PRIMARY KEY)"
    );
    await client.query(
      readFileSync(
        new NodeURL("../../../../sql-migrations/107_goals_based_organization.sql", import.meta.url),
        "utf8"
      )
    );
    // Use the checked-in KPI DDL only. The unrelated historical link-table
    // section of 090 has a trailing comma and is not part of this fixture.
    const kpiDdl = readFileSync(
      new NodeURL(
        "../../../../sql-migrations/090_spine_kpi_signal_first_class.sql",
        import.meta.url
      ),
      "utf8"
    );
    await client.query(kpiDdl.slice(0, kpiDdl.indexOf("-- ─── 2. SIGNAL RECORDS")));
  });
  beforeEach(async () => {
    await client.query(
      "TRUNCATE spine.goal_evaluations, spine.metric_observations, spine.goal_metric_targets, spine.metric_source_bindings, spine.metric_definitions, spine.organization_goals, spine.organization_objectives, spine.organization_operating_profiles, platform.tenants CASCADE"
    );
    await client.query(`INSERT INTO platform.tenants VALUES('tenant-a'),('tenant-b');
      INSERT INTO spine.organization_operating_profiles(profile_id,tenant_id,version,primary_category,owner_id) VALUES('profile-a','tenant-a',1,'product','person-a'),('profile-b','tenant-b',1,'product','person-b');
      INSERT INTO spine.organization_objectives(objective_id,tenant_id,profile_version,title,owner_id) VALUES('objective-a','tenant-a',1,'Goal','person-a'),('objective-b','tenant-b',1,'Goal','person-b');
      INSERT INTO spine.organization_goals(goal_id,tenant_id,objective_id,profile_version,title,owner_id,account_id,lifecycle_state) VALUES('goal-a','tenant-a','objective-a',1,'Goal','person-a','account-a','active'),('goal-b','tenant-b','objective-b',1,'Goal','person-b','account-b','active');
      INSERT INTO spine.metric_definitions(metric_id,definition_version,tenant_id,metric_key,name,formula_or_aggregation,output_unit,direction) VALUES('metric-a',3,'tenant-a','revenue','Revenue','sum','usd','higher_is_better'),('metric-b',3,'tenant-b','revenue','Revenue','sum','usd','higher_is_better');
      INSERT INTO spine.metric_source_bindings(binding_id,tenant_id,metric_id,definition_version,binding_version,source_system,lifecycle_state) VALUES('binding-a','tenant-a','metric-a',3,7,'fixture-crm','active');
      INSERT INTO spine.goal_metric_targets(target_id,tenant_id,goal_id,goal_version,metric_id,definition_version,baseline_value,target_value,direction,owner_id,effective_version) VALUES('target-a','tenant-a','goal-a',1,'metric-a',3,0,100,'higher_is_better','person-a',2);`);
  });
  afterAll(async () => {
    await client?.end();
  });
  const counts = async () =>
    (
      await client.query(
        "SELECT (SELECT count(*)::int FROM spine.metric_observations) AS observations,(SELECT count(*)::int FROM spine.goal_evaluations) AS evaluations"
      )
    ).rows[0];

  it("persists the actual metric and binding versions and deduplicates identical replay", async () => {
    expect(await evaluateGoalsForCanonicalKpi(sql, kpi)).toBe(1);
    expect(await evaluateGoalsForCanonicalKpi(sql, kpi)).toBe(1);
    expect(await counts()).toEqual({ observations: 1, evaluations: 1 });
    const row = (await client.query("SELECT * FROM spine.metric_observations")).rows[0];
    expect(row).toMatchObject({
      tenant_id: "tenant-a",
      metric_id: "metric-a",
      definition_version: 3,
      binding_version: 7,
      account_id: "account-a",
      value: 50,
      source_versions: {
        binding_id: "binding-a",
        definition_version: "3",
        binding_version: "7",
        source_system: "fixture-crm",
      },
      evidence_refs: ["evidence-a"],
    });
    const evaluation = (await client.query("SELECT * FROM spine.goal_evaluations")).rows[0];
    expect(evaluation).toMatchObject({
      goal_id: "goal-a",
      target_version: 2,
      observation_id: row.observation_id,
      progress: 0.5,
    });
  });

  it("creates a new immutable snapshot when the value or binding version changes", async () => {
    await evaluateGoalsForCanonicalKpi(sql, kpi);
    await evaluateGoalsForCanonicalKpi(sql, { ...kpi, value: 80 });
    await client.query("UPDATE spine.metric_source_bindings SET binding_version=8");
    await evaluateGoalsForCanonicalKpi(sql, { ...kpi, value: 80 });
    expect(await counts()).toEqual({ observations: 3, evaluations: 3 });
    expect(
      (
        await client.query(
          "SELECT value FROM spine.metric_observations WHERE binding_version=7 ORDER BY value"
        )
      ).rows.map((r) => r.value)
    ).toEqual([50, 80]);
  });

  it.each([
    "missing",
    "revoked",
    "ambiguous",
    "foreign-definition",
    "foreign-goal",
    "foreign-binding",
    "other-account",
    "other-source",
    "other-unit",
    "unsupported-filter",
  ])("leaves %s provenance unmeasured", async (reason) => {
    if (reason === "missing") await client.query("DELETE FROM spine.metric_source_bindings");
    if (reason === "revoked")
      await client.query("UPDATE spine.metric_source_bindings SET lifecycle_state='revoked'");
    if (reason === "ambiguous")
      await client.query(
        "INSERT INTO spine.metric_source_bindings SELECT 'binding-extra',tenant_id,metric_id,definition_version,binding_version,canonical_field_paths,source_system,source_authority_rule,filters,refresh_expectation,lifecycle_state,created_at,updated_at FROM spine.metric_source_bindings"
      );
    if (reason === "foreign-definition")
      await client.query("UPDATE spine.goal_metric_targets SET metric_id='metric-b'");
    if (reason === "foreign-goal")
      await client.query("UPDATE spine.goal_metric_targets SET goal_id='goal-b'");
    if (reason === "foreign-binding")
      await client.query("UPDATE spine.metric_source_bindings SET tenant_id='tenant-b'");
    if (reason === "other-account")
      await client.query("UPDATE spine.organization_goals SET account_id='account-other'");
    if (reason === "other-source")
      await client.query("UPDATE spine.metric_source_bindings SET source_system='other-crm'");
    if (reason === "other-unit")
      await client.query("UPDATE spine.metric_definitions SET output_unit='count'");
    if (reason === "unsupported-filter")
      await client.query(
        'UPDATE spine.metric_source_bindings SET filters=\'{"region":"unknown"}\''
      );
    expect(await evaluateGoalsForCanonicalKpi(sql, kpi)).toBe(0);
    expect(await counts()).toEqual({ observations: 0, evaluations: 0 });
  });

  it("does not invent an observation time or bind account data to organization goals", async () => {
    expect(await evaluateGoalsForCanonicalKpi(sql, { ...kpi, last_calculated_at: undefined })).toBe(
      0
    );
    expect(await evaluateGoalsForCanonicalKpi(sql, { ...kpi, last_calculated_at: "invalid" })).toBe(
      0
    );
    await client.query("UPDATE spine.organization_goals SET account_id=NULL");
    expect(await evaluateGoalsForCanonicalKpi(sql, kpi)).toBe(0);
    expect(await counts()).toEqual({ observations: 0, evaluations: 0 });
  });

  it.each([
    ["account-b", 1],
    ["account-a", 0],
  ] as const)(
    "resolves disjoint account bindings but denies overlapping scope %s",
    async (otherAccount, expected) => {
      await client.query(
        'UPDATE spine.metric_source_bindings SET filters=\'{"account_id":"account-a"}\''
      );
      await client.query(
        "INSERT INTO spine.metric_source_bindings(binding_id,tenant_id,metric_id,definition_version,binding_version,source_system,lifecycle_state,filters) VALUES('binding-other','tenant-a','metric-a',3,8,'fixture-crm','active',$1::jsonb)",
        [JSON.stringify({ account_id: otherAccount })]
      );
      expect(await evaluateGoalsForCanonicalKpi(sql, kpi)).toBe(expected);
      expect(await counts()).toEqual({ observations: expected, evaluations: expected });
      if (expected)
        expect(
          (await client.query("SELECT source_versions FROM spine.metric_observations")).rows[0]
            .source_versions.binding_id
        ).toBe("binding-a");
    }
  );

  it.each([
    ["source_authority_rule", "approved-evidence-only"],
    ["canonical_field_paths", '["account.revenue"]'],
    ["refresh_expectation", "hourly"],
  ])("leaves unsupported %s unmeasured with an explicit reason", async (field, rule) => {
    const updates: Record<string, string> = {
      source_authority_rule: "UPDATE spine.metric_source_bindings SET source_authority_rule=$1",
      canonical_field_paths:
        "UPDATE spine.metric_source_bindings SET canonical_field_paths=$1::jsonb",
      refresh_expectation: "UPDATE spine.metric_source_bindings SET refresh_expectation=$1",
    };
    await client.query(updates[field], [rule]);
    expect(await evaluateGoalsForCanonicalKpi(sql, kpi)).toBe(0);
    expect(await evaluateGoalsForCanonicalKpi(sql, kpi)).toBe(0);
    expect(await counts()).toEqual({ observations: 0, evaluations: 1 });
    expect(
      (
        await client.query(
          "SELECT result,progress,observation_id,missing_requirements FROM spine.goal_evaluations"
        )
      ).rows[0]
    ).toEqual({
      result: "unmeasurable",
      progress: null,
      observation_id: null,
      missing_requirements: [`unsupported_${field}`],
    });
  });

  async function seedKpiAndSecondGoal() {
    await client.query(`INSERT INTO spine.kpi_records(id,kpi_id,tenant_id,domain,metric_name,metric_key,value,unit,period,entity_type,entity_id,source_system,source_record_id,last_calculated_at,evidence_refs)
      VALUES('kpi-a','kpi-a','tenant-a','sales','Revenue','revenue',50,'usd','month','account','account-a','fixture-crm','source-a','2026-10-28T00:00:00Z','["evidence-a"]');
      INSERT INTO spine.organization_goals(goal_id,tenant_id,objective_id,profile_version,title,owner_id,account_id,lifecycle_state)
      VALUES('goal-other','tenant-a','objective-a',1,'Other','person-a','account-a','active');
      INSERT INTO spine.goal_metric_targets(target_id,tenant_id,goal_id,goal_version,metric_id,definition_version,baseline_value,target_value,direction,owner_id,effective_version)
      VALUES('target-other','tenant-a','goal-other',1,'metric-a',3,0,100,'higher_is_better','person-a',2);`);
  }

  it("remeasures the requested metric identity and goal with original source provenance", async () => {
    await seedKpiAndSecondGoal();
    expect(
      await ingestGoalRemeasurementRequest(sql, {
        tenantId: "tenant-a",
        accountId: "account-a",
        goal_id: "goal-a",
        metric_id: "metric-a",
        reason: "binding_change",
      })
    ).toEqual({ enqueued: true, evaluations: 1 });
    const rows = (
      await client.query(
        "SELECT goal_id,metric_id,binding_version,source_versions,evidence_refs,calculated_at FROM spine.metric_observations"
      )
    ).rows;
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      goal_id: "goal-a",
      metric_id: "metric-a",
      binding_version: 7,
      source_versions: { source_system: "fixture-crm", source_record_id: "source-a" },
      evidence_refs: ["evidence-a"],
    });
    expect(rows[0].calculated_at.toISOString()).toBe("2026-10-28T00:00:00.000Z");
  });

  it("deduplicates the same period after PostgreSQL normalizes timestamp spelling", async () => {
    await seedKpiAndSecondGoal();
    const periodStart = "2026-10-01T00:00:00Z";
    const periodEnd = "2026-10-31T23:59:59+00:00";
    await client.query("UPDATE spine.kpi_records SET period_start=$1,period_end=$2", [
      periodStart,
      periodEnd,
    ]);
    await evaluateGoalsForCanonicalKpi(
      sql,
      { ...kpi, period_start: periodStart, period_end: periodEnd },
      { goalId: "goal-a" }
    );
    await ingestGoalRemeasurementRequest(sql, {
      tenantId: "tenant-a",
      goal_id: "goal-a",
      metric_id: "metric-a",
    });
    expect(await counts()).toEqual({ observations: 1, evaluations: 1 });
  });

  it("does not process a newer pending request instead of the event just enqueued", async () => {
    await seedKpiAndSecondGoal();
    await client.query(
      "INSERT INTO spine.goal_remeasurement_outbox(event_id,tenant_id,goal_id,reason,created_at) VALUES('concurrent','tenant-a','goal-other','manual','2099-01-01')"
    );
    await ingestGoalRemeasurementRequest(sql, {
      tenantId: "tenant-a",
      goal_id: "goal-a",
      metric_id: "metric-a",
    });
    expect((await client.query("SELECT goal_id FROM spine.goal_evaluations")).rows).toEqual([
      { goal_id: "goal-a" },
    ]);
    expect(
      (
        await client.query(
          "SELECT processed_at FROM spine.goal_remeasurement_outbox WHERE event_id='concurrent'"
        )
      ).rows[0].processed_at
    ).toBeNull();
    expect(
      (
        await client.query(
          "SELECT processed_at FROM spine.goal_remeasurement_outbox WHERE event_id!='concurrent'"
        )
      ).rows[0].processed_at
    ).toBeInstanceOf(Date);
  });

  it("does not broaden a foreign metric or goal request to local goals", async () => {
    await seedKpiAndSecondGoal();
    for (const scope of [{ metric_id: "metric-b" }, { goal_id: "goal-b" }]) {
      expect(
        (await ingestGoalRemeasurementRequest(sql, { tenantId: "tenant-a", ...scope })).evaluations
      ).toBe(0);
    }
    expect(await counts()).toEqual({ observations: 0, evaluations: 0 });
  });

  it("does not acknowledge an event owned by another tenant", async () => {
    await client.query(
      "INSERT INTO spine.goal_remeasurement_outbox(event_id,tenant_id,reason) VALUES('foreign-event','tenant-b','manual')"
    );
    await processGoalRemeasurementOutboxRow(sql, {
      event_id: "foreign-event",
      tenant_id: "tenant-a",
      goal_id: null,
      metric_id: null,
      account_id: null,
      reason: "manual",
    });
    expect(
      (
        await client.query(
          "SELECT processed_at FROM spine.goal_remeasurement_outbox WHERE event_id='foreign-event'"
        )
      ).rows[0].processed_at
    ).toBeNull();
  });

  it("persists bounded continuation and completes all 25 matching KPIs after resuming", async () => {
    await seedKpiAndSecondGoal();
    await client.query(`INSERT INTO spine.kpi_records(id,kpi_id,tenant_id,domain,metric_name,metric_key,value,unit,period,entity_type,entity_id,source_system,last_calculated_at)
      SELECT 'kpi-extra-' || n,'kpi-extra-' || n,'tenant-a','sales','Revenue','revenue',n,'usd','month','account','account-a','fixture-crm','2026-10-28T00:00:00Z' FROM generate_series(1,24) n`);
    expect(
      (
        await ingestGoalRemeasurementRequest(sql, {
          tenantId: "tenant-a",
          goal_id: "goal-a",
          metric_id: "metric-a",
        })
      ).evaluations
    ).toBe(20);
    expect(await counts()).toEqual({ observations: 20, evaluations: 20 });
    const checkpoint = (await client.query("SELECT * FROM spine.goal_remeasurement_outbox"))
      .rows[0];
    expect(checkpoint.processed_at).toBeNull();
    expect(checkpoint.payload.remeasurement.after_kpi_id).toEqual(expect.any(String));
    await processGoalRemeasurementOutboxRow(sql, { ...checkpoint, payload: {} });
    expect(
      (await client.query("SELECT payload FROM spine.goal_remeasurement_outbox")).rows[0].payload
    ).toEqual(checkpoint.payload);
    expect(await drainGoalRemeasurementOutbox(sql, 1)).toEqual({ processed: 1, evaluations: 5 });
    expect(await counts()).toEqual({ observations: 25, evaluations: 25 });
    const completed = (await client.query("SELECT * FROM spine.goal_remeasurement_outbox")).rows[0];
    expect(completed.processed_at).toBeInstanceOf(Date);
    expect(await drainGoalRemeasurementOutbox(sql, 1)).toEqual({ processed: 0, evaluations: 0 });
    // An older in-flight worker can replay its page, but cannot regress the
    // checkpoint or acknowledge a different state after completion.
    expect((await processGoalRemeasurementOutboxRow(sql, checkpoint)).completed).toBe(false);
    expect((await client.query("SELECT * FROM spine.goal_remeasurement_outbox")).rows[0]).toEqual(
      completed
    );
    expect(await counts()).toEqual({ observations: 25, evaluations: 25 });
  });
});
