import { readFileSync } from "node:fs";
import { URL as NodeURL } from "node:url";
import { Client } from "pg";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

const databaseUrl = process.env.SPINE_LOCAL_GOAL_CONSTRAINTS_TEST_DATABASE_URL;
const required = process.env.SPINE_LOCAL_STORAGE_TEST_REQUIRED === "true";
const localSuite = databaseUrl || required ? describe : describe.skip;

localSuite("goals tenant reference migration (local PostgreSQL)", () => {
  let client: Client;
  const migration = readFileSync(
    new NodeURL("../../../../sql-migrations/108_goals_tenant_references.sql", import.meta.url),
    "utf8"
  );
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
      target.pathname !== "/goal_constraints_review" ||
      process.env.SPINE_LOCAL_STORAGE_TEST_OWNED !== "true"
    )
      throw new Error("Disposable owned local goal_constraints_review database required");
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
    await client.query(migration);
  });
  beforeEach(async () => {
    await client.query("TRUNCATE platform.tenants CASCADE");
    await client.query(`INSERT INTO platform.tenants VALUES('tenant-a'),('tenant-b');
      INSERT INTO spine.organization_operating_profiles(profile_id,tenant_id,version,primary_category,owner_id) VALUES('profile-a','tenant-a',1,'product','person-a'),('profile-b','tenant-b',2,'product','person-b');
      INSERT INTO spine.organization_objectives(objective_id,tenant_id,profile_version,title,owner_id) VALUES('objective-a','tenant-a',1,'Goal','person-a'),('objective-b','tenant-b',2,'Goal','person-b');
      INSERT INTO spine.organization_goals(goal_id,tenant_id,objective_id,profile_version,title,owner_id,lifecycle_state) VALUES('goal-a','tenant-a','objective-a',1,'Goal','person-a','active'),('goal-b','tenant-b','objective-b',2,'Goal','person-b','active');
      INSERT INTO spine.metric_definitions(metric_id,definition_version,tenant_id,metric_key,name,formula_or_aggregation,output_unit,direction) VALUES('metric-a',3,'tenant-a','revenue','Revenue','sum','usd','higher_is_better'),('metric-b',3,'tenant-b','revenue','Revenue','sum','usd','higher_is_better');
      INSERT INTO spine.metric_source_bindings(binding_id,tenant_id,metric_id,definition_version,binding_version) VALUES('binding-a','tenant-a','metric-a',3,7);
      INSERT INTO spine.goal_metric_targets(target_id,tenant_id,goal_id,goal_version,metric_id,definition_version,direction,owner_id) VALUES('target-a','tenant-a','goal-a',1,'metric-a',3,'higher_is_better','person-a'),('target-b','tenant-b','goal-b',1,'metric-b',3,'higher_is_better','person-b');
      INSERT INTO spine.metric_observations(observation_id,tenant_id,metric_id,definition_version,binding_version,goal_id,unit) VALUES('observation-a','tenant-a','metric-a',3,7,'goal-a','usd'),('observation-b','tenant-b','metric-b',3,7,'goal-b','usd');
      INSERT INTO spine.goal_evaluations(evaluation_id,tenant_id,goal_id,goal_version,target_id,target_version,observation_id,result) VALUES('evaluation-a','tenant-a','goal-a',1,'target-a',1,'observation-a','unknown'),('evaluation-b','tenant-b','goal-b',1,'target-b',1,'observation-b','unknown');
      INSERT INTO spine.goal_contribution_links(link_id,tenant_id,from_goal_id,to_ref_type,to_ref_id,link_type) VALUES('link-a','tenant-a','goal-a','goal','goal-a','supports');
      INSERT INTO spine.outcome_evidence(evidence_id,tenant_id,category,goal_id) VALUES('evidence-a','tenant-a','provider','goal-a');
      INSERT INTO spine.goal_remeasurement_outbox(event_id,tenant_id,goal_id,reason) VALUES('event-a','tenant-a','goal-a','manual');`);
  });
  afterAll(async () => {
    await client?.end();
  });

  it.each([
    [
      "objective profile",
      "UPDATE spine.organization_objectives SET profile_version=2 WHERE objective_id='objective-a'",
    ],
    [
      "parent objective",
      "UPDATE spine.organization_objectives SET parent_objective_id='objective-b' WHERE objective_id='objective-a'",
    ],
    [
      "goal objective",
      "UPDATE spine.organization_goals SET objective_id='objective-b' WHERE goal_id='goal-a'",
    ],
    [
      "goal profile",
      "UPDATE spine.organization_goals SET profile_version=2 WHERE goal_id='goal-a'",
    ],
    [
      "binding definition",
      "UPDATE spine.metric_source_bindings SET metric_id='metric-b' WHERE binding_id='binding-a'",
    ],
    [
      "target goal",
      "UPDATE spine.goal_metric_targets SET goal_id='goal-b' WHERE target_id='target-a'",
    ],
    [
      "target definition",
      "UPDATE spine.goal_metric_targets SET metric_id='metric-b' WHERE target_id='target-a'",
    ],
    [
      "observation definition",
      "UPDATE spine.metric_observations SET metric_id='metric-b' WHERE observation_id='observation-a'",
    ],
    [
      "observation goal",
      "UPDATE spine.metric_observations SET goal_id='goal-b' WHERE observation_id='observation-a'",
    ],
    [
      "observation supersedes",
      "UPDATE spine.metric_observations SET supersedes_observation_id='observation-b' WHERE observation_id='observation-a'",
    ],
    [
      "evaluation goal",
      "UPDATE spine.goal_evaluations SET goal_id='goal-b' WHERE evaluation_id='evaluation-a'",
    ],
    [
      "evaluation target",
      "UPDATE spine.goal_evaluations SET target_id='target-b' WHERE evaluation_id='evaluation-a'",
    ],
    [
      "evaluation observation",
      "UPDATE spine.goal_evaluations SET observation_id='observation-b' WHERE evaluation_id='evaluation-a'",
    ],
    [
      "evaluation supersedes",
      "UPDATE spine.goal_evaluations SET supersedes_evaluation_id='evaluation-b' WHERE evaluation_id='evaluation-a'",
    ],
    [
      "contribution source",
      "UPDATE spine.goal_contribution_links SET from_goal_id='goal-b' WHERE link_id='link-a'",
    ],
    [
      "outcome goal",
      "UPDATE spine.outcome_evidence SET goal_id='goal-b' WHERE evidence_id='evidence-a'",
    ],
    [
      "remeasurement goal",
      "UPDATE spine.goal_remeasurement_outbox SET goal_id='goal-b' WHERE event_id='event-a'",
    ],
  ])("rejects a foreign-tenant %s reference", async (_label, query) => {
    await expect(client.query(query)).rejects.toMatchObject({ code: "23503" });
  });

  it("reapplies without changing valid data and validates every new constraint", async () => {
    const before = (
      await client.query("SELECT * FROM spine.metric_observations ORDER BY observation_id")
    ).rows;
    await client.query(migration);
    expect(
      (await client.query("SELECT * FROM spine.metric_observations ORDER BY observation_id")).rows
    ).toEqual(before);
    const constraints = (
      await client.query(
        "SELECT convalidated FROM pg_constraint WHERE connamespace='spine'::regnamespace AND conname LIKE '%_tenant_fk'"
      )
    ).rows;
    expect(constraints).toHaveLength(17);
    expect(constraints.every((row) => row.convalidated)).toBe(true);
  });

  it("supports tenant deletion without leaving dangling scoped rows", async () => {
    await client.query("DELETE FROM platform.tenants WHERE id='tenant-a'");
    expect((await client.query("SELECT tenant_id FROM spine.goal_evaluations")).rows).toEqual([
      { tenant_id: "tenant-b" },
    ]);
  });

  it("rolls back the migration without rewriting an existing invalid reference", async () => {
    await client.query(
      "ALTER TABLE spine.organization_objectives DROP CONSTRAINT organization_objectives_profile_tenant_fk; ALTER TABLE spine.organization_goals DROP CONSTRAINT organization_goals_objective_tenant_fk"
    );
    await client.query(
      "UPDATE spine.organization_goals SET objective_id='objective-b' WHERE goal_id='goal-a'"
    );
    try {
      await expect(client.query(migration)).rejects.toMatchObject({ code: "23503" });
      await client.query("ROLLBACK");
      expect(
        (
          await client.query(
            "SELECT objective_id FROM spine.organization_goals WHERE goal_id='goal-a'"
          )
        ).rows
      ).toEqual([{ objective_id: "objective-b" }]);
      expect(
        (
          await client.query(
            "SELECT conname FROM pg_constraint WHERE conname IN ('organization_objectives_profile_tenant_fk','organization_goals_objective_tenant_fk')"
          )
        ).rows
      ).toHaveLength(0);
    } finally {
      await client.query("ROLLBACK");
      await client.query(
        "UPDATE spine.organization_goals SET objective_id='objective-a' WHERE goal_id='goal-a'"
      );
      await client.query(migration);
    }
  });
});
