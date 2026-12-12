#!/usr/bin/env node
// Compile an explicit fresh TEST baseline. Never replay this over existing data:
// membership migration 023 rebuilds a historical table. No remote apply here.
import { readFileSync, writeFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

export const TEST_ONBOARDING_MIGRATIONS = [
  "sql-migrations/d1/016_gateway_auth_tables.sql",
  "services/tenants/migrations/0001_init_tenants.sql",
  "sql-migrations/d1/023_tenant_users_principal_membership.sql",
  "sql-migrations/d1/012_workbench_runtime_wiring.sql",
  "services/tenants/migrations/0006_connectors.sql",
  "sql-migrations/d1/017_tenant_connections_single_home.sql",
  "sql-migrations/d1/014_connection_binding_authorization_status.sql",
  "sql-migrations/d1/018_tenant_fabric_objects.sql",
  "sql-migrations/d1/020_host_estate_reports.sql",
  "services/mcp-connector/migrations/0001_oauth_tables.sql",
  "services/connector-sync/d1_migrations/0001_sync_checkpoints.sql",
  "sql-migrations/d1/025_onboarding_view_registry.sql",
];

export function compileTestOnboardingSchema(root = fileURLToPath(new URL("../../", import.meta.url))) {
  const sql = TEST_ONBOARDING_MIGRATIONS.map(path => `-- Source: ${path}\n${readFileSync(resolve(root, path), "utf8")}\n`).join("\n") + "\n";
  return { sql, sha256: createHash("sha256").update(sql).digest("hex") };
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  if (process.argv[2] !== "--output" || !process.argv[3]) {
    throw new Error("Usage: test-onboarding-schema.mjs --output <local.sql>; compilation only, empty TEST target required before apply");
  }
  const { sql, sha256 } = compileTestOnboardingSchema();
  writeFileSync(process.argv[3], sql);
  console.log(JSON.stringify({ output: process.argv[3], sha256, migrations: TEST_ONBOARDING_MIGRATIONS.length, remoteApplied: false }));
}
