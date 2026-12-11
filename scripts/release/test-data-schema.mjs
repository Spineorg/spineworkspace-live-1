// Compile reviewed TEST additions. Never executes SQL or selects a remote target.
import { readFileSync, writeFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const OUTBOX_SOURCE = "sql-migrations/100_pipeline_outbox_and_tenant_promotion_policy.sql";
const DOMAIN_SOURCE = "services/pipeline/migrations/0003_entity_spine.sql";
const DOMAIN_TABLES = ["decide_data", "build_data", "grow_data", "run_data", "cross_data"];

function read(root, path) {
  return readFileSync(resolve(root, path), "utf8");
}

// Fixed, repository-owned DDL sources only. Extract named CREATE statements,
// excluding destructive historical rebuilds, cleanup and duplicate ALTERs.
function creates(root, path, tables) {
  const source = read(root, path).replace(/--[^\n]*/g, "");
  const statements = [
    ...source.matchAll(/CREATE\s+(?:TABLE|(?:UNIQUE\s+)?INDEX)\s+[\s\S]*?;/gi),
  ].map((m) => m[0]);
  const selected = [];
  for (const table of tables) {
    const definition = statements.find((s) =>
      new RegExp(`^CREATE\\s+TABLE\\s+(?:IF NOT EXISTS\\s+)?${table}\\s*\\(`, "i").test(s)
    );
    if (!definition) throw new Error(`Missing reviewed table ${table} in ${path}`);
    selected.push(
      definition,
      ...statements.filter(
        (s) =>
          /^CREATE\s+(?:UNIQUE\s+)?INDEX/i.test(s) &&
          new RegExp(`\\bON\\s+${table}\\s*\\(`, "i").test(s)
      )
    );
  }
  return (
    `-- Source: ${path}\n` +
    selected
      .map((s) => s.replace(/^CREATE (TABLE|INDEX) (?!IF NOT EXISTS)/i, "CREATE $1 IF NOT EXISTS "))
      .join("\n") +
    "\n"
  );
}

// Fresh-only CREATE form of the separately reviewed additive migration. Existing
// baseline ledgers must use migration027 after schema inventory, not this bootstrap.
function freshActionLedger(root) {
  const source = "sql-migrations/d1/027_workbench_action_ledger.sql";
  const additions = [
    ...read(root, source).matchAll(/^ALTER TABLE action_runs ADD COLUMN ([a-z_]+ TEXT);$/gm),
  ].map((match) => match[1]);
  if (additions.length !== 3)
    throw new Error("Review changed action ledger migration before compiling the fresh schema");
  return creates(root, source, [
    "situations",
    "action_proposals",
    "action_runs",
    "action_audit",
  ]).replace(
    "CREATE TABLE IF NOT EXISTS action_runs (",
    `CREATE TABLE IF NOT EXISTS action_runs (\n  ${additions.join(",\n  ")},`
  );
}

// Fresh schemas fold the additive columns into CREATE. Existing databases use
// migration109; replaying bootstrap CREATEs is not a substitute for migration.
function freshWorkRetry(root) {
  const source = "sql-migrations/109_work_retry_revisions.sql";
  const migration = read(root, source);
  const additions = [
    ...migration.matchAll(/^ALTER TABLE pipeline_work_retry_events ADD COLUMN ([^;]+);$/gm),
  ].map((match) => match[1]);
  const revisionIndex = migration.match(
    /CREATE UNIQUE INDEX IF NOT EXISTS idx_work_retry_revision[^;]+;/
  )?.[0];
  if (additions.length !== 2 || !revisionIndex)
    throw new Error("Review changed Work retry migration before compiling the fresh schema");
  return [
    creates(root, source, ["pipeline_work_write_revisions"]),
    creates(root, "sql-migrations/103_work_canonical_retry_outbox.sql", [
      "pipeline_work_retry_events",
    ]).replace(
      "CREATE TABLE IF NOT EXISTS pipeline_work_retry_events (",
      `CREATE TABLE IF NOT EXISTS pipeline_work_retry_events (\n  ${additions.join(",\n  ")},`
    ),
    revisionIndex,
  ].join("\n");
}

// Fresh source tables incorporate reviewed migration028 without inferring legacy
// ownership. Existing tables require target-shape review and the additive migration.
function freshPrivateKnowledge(root) {
  const source = "sql-migrations/d1/028_knowledge_private_scopes.sql";
  const migration = read(root, source);
  let schema = creates(root, "sql-migrations/d1/0001_unified_schema.sql", [
    "ai_conversations", "ai_messages", "ai_memories", "ai_sessions", "ai_session_memories",
    "files", "file_versions", "file_embeddings", "document_chunks",
  ]);
  const additions = [...migration.matchAll(/^ALTER TABLE (ai_conversations|ai_memories) ADD COLUMN ([^;]+);$/gm)];
  if (additions.length !== 4) throw new Error("Review changed Knowledge private scope migration before compiling the fresh schema");
  for (const [, table, column] of additions) {
    schema = schema.replace(`CREATE TABLE IF NOT EXISTS ${table} (`, `CREATE TABLE IF NOT EXISTS ${table} (\n  ${column},`);
  }
  const indexes=[...migration.matchAll(/CREATE INDEX IF NOT EXISTS idx_ai_(?:conversations_private_scope|memories_private_scope)[^;]+;/g)].map(m=>m[0]);
  return schema + "\n" + creates(root, source, ["triage_results", "extraction_feedback"]) + "\n" + indexes.join("\n");
}

export function compileTestDataSchema(
  kind,
  root = fileURLToPath(new URL("../../", import.meta.url))
) {
  const outbox = creates(root, OUTBOX_SOURCE, ["pipeline_outbox_events"]);
  let sql;
  if (kind === "canonical") {
    sql = read(root, "sql-migrations/080_canonical_spine_entities.sql") + "\n" + outbox;
  } else if (kind === "operational") {
    let domains = creates(root, DOMAIN_SOURCE, DOMAIN_TABLES);
    for (const table of DOMAIN_TABLES) {
      domains = domains.replace(
        `CREATE TABLE IF NOT EXISTS ${table} (`,
        `CREATE TABLE IF NOT EXISTS ${table} (\n    tenant_id TEXT NOT NULL,`
      );
      domains += `CREATE INDEX IF NOT EXISTS idx_${table}_tenant ON ${table}(tenant_id, type);\n`;
    }
    sql = [
      read(root, "sql-migrations/d1/026_org_memory_current.sql"),
      freshActionLedger(root),
      freshPrivateKnowledge(root),
      creates(root, "services/pipeline/migrations/0004_memory_promotion_audit.sql", [
        "memory_promotion_audit",
      ]),
      outbox,
      domains,
      freshWorkRetry(root),
      creates(root, "sql-migrations/008_d1_edge_cache.sql", ["entity360_cache"]),
      creates(root, "services/pipeline/migrations/0010_canonical_spine.sql", [
        "pipeline_quarantine",
        "spine_schema_registry",
      ]),
    ].join("\n");
  } else throw new Error("Schema kind must be operational or canonical");
  return {
    sql: sql + "\n",
    sha256: createHash("sha256")
      .update(sql + "\n")
      .digest("hex"),
  };
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  if (process.argv[3] !== "--output" || !process.argv[4])
    throw new Error("Usage: test-data-schema.mjs <operational|canonical> --output <local.sql>");
  const { sql, sha256 } = compileTestDataSchema(process.argv[2]);
  writeFileSync(process.argv[4], sql);
  console.log(
    JSON.stringify({ output: process.argv[4], kind: process.argv[2], sha256, remoteApplied: false })
  );
}
