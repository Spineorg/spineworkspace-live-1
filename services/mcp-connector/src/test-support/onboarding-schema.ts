import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { TEST_ONBOARDING_MIGRATIONS } from "../../../../scripts/release/test-onboarding-schema.mjs";

// The OAuth refresh tests run on the TEST onboarding baseline that
// scripts/release/test-onboarding-schema.mjs compiles. Every input is read from
// the repository, including services/tenants (imported in batch 1), except one:
// connector-sync arrives in batch 2 (decision D6). Until then this reads a
// byte-identical copy of its migration from spineworkspace-live@85430ae. Once
// the real file exists it is always used, and it must still match its copy;
// then delete this helper and the copy, and import compileTestOnboardingSchema
// from the release script again.
const PENDING: Record<string, string> = {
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
