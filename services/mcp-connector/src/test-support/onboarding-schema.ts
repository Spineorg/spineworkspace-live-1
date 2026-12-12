import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { TEST_ONBOARDING_MIGRATIONS } from "../../../../scripts/release/test-onboarding-schema.mjs";

// The OAuth refresh tests run on the TEST onboarding baseline that
// scripts/release/test-onboarding-schema.mjs compiles. Two of its inputs belong
// to services this repository has not imported yet: tenants (batch 1) and
// connector-sync (batch 2). Until they arrive, this reads byte-identical copies
// of those two files from spineworkspace-live@85430ae. A file that exists in
// the repository is always used, and it must still match its copy. Once both
// exist, delete this helper and its copies, and import
// compileTestOnboardingSchema from the release script again.
const PENDING: Record<string, string> = {
  "services/tenants/migrations/0001_init_tenants.sql": "tenants.0001_init_tenants.sql",
  "services/connector-sync/d1_migrations/0001_sync_checkpoints.sql": "connector-sync.0001_sync_checkpoints.sql",
};

const repositoryRoot = fileURLToPath(new URL("../../../../", import.meta.url));
const pendingCopies = fileURLToPath(new URL("./pending-migrations/", import.meta.url));

function migration(path: string): string {
  const copy = PENDING[path] ? readFileSync(pendingCopies + PENDING[path], "utf8") : null;
  if (!copy || existsSync(repositoryRoot + path)) {
    const sql = readFileSync(repositoryRoot + path, "utf8");
    if (copy !== null && sql !== copy) {
      throw new Error(`${path} now exists and differs from its pending copy; delete the copy and this fallback`);
    }
    return sql;
  }
  return copy;
}

/** The same SQL as compileTestOnboardingSchema() in scripts/release/test-onboarding-schema.mjs. */
export function compileTestOnboardingSchema(): { sql: string; sha256: string } {
  const sql = TEST_ONBOARDING_MIGRATIONS.map((path) => `-- Source: ${path}\n${migration(path)}\n`).join("\n") + "\n";
  return { sql, sha256: createHash("sha256").update(sql).digest("hex") };
}
