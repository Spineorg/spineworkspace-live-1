/** D1-owned registration intent; PostgreSQL never blocks entry after D1 is ready. */
import {
  ensureCanonicalTenant,
  hasFreshCanonicalTenant,
  type CanonicalRegistrationDeps,
  type CanonicalTenantState,
} from "./canonical-registration";
import type { HyperdriveLike } from "./spine-postgres";

type Metadata = Record<string, unknown>;
interface Intent {
  target: string;
  attempt: string;
  attempts: number;
  state: "pending" | "failed" | "completed";
  leaseUntil: number;
  retryAfter: number;
}
const KEY = "canonical_tenant_registration";
const object = (value: unknown): Metadata | null =>
  value && typeof value === "object" && !Array.isArray(value) ? (value as Metadata) : null;
function intent(value: unknown): Intent | null {
  const row = object(value);
  return row &&
    typeof row.target === "string" &&
    typeof row.attempt === "string" &&
    Number.isSafeInteger(row.attempts) &&
    Number(row.attempts) > 0 &&
    Number(row.attempts) <= 100 &&
    ["pending", "failed", "completed"].includes(String(row.state)) &&
    Number.isSafeInteger(row.leaseUntil) &&
    Number(row.leaseUntil) >= 0 &&
    Number.isSafeInteger(row.retryAfter) &&
    Number(row.retryAfter) >= 0
    ? (row as unknown as Intent)
    : null;
}
async function read(db: D1Database, tenantId: string) {
  const row = await db
    .prepare("SELECT metadata FROM tenants WHERE id = ?")
    .bind(tenantId)
    .first<{ metadata: string | null }>();
  if (!row || (row.metadata !== null && typeof row.metadata !== "string")) return null;
  const parsed = row.metadata === null ? null : JSON.parse(row.metadata);
  const metadata = parsed === null ? {} : object(parsed);
  return metadata ? { raw: row.metadata, metadata } : null;
}
async function write(
  db: D1Database,
  tenantId: string,
  previous: string | null,
  metadata: Metadata
): Promise<boolean> {
  const result = await db
    .prepare("UPDATE tenants SET metadata = ?, updated_at = ? WHERE id = ? AND metadata IS ?")
    .bind(JSON.stringify(metadata), new Date().toISOString(), tenantId, previous)
    .run();
  return result.meta.changes === 1;
}

/**
 * Every actual Workspace initial-data read and entry may resume this intent.
 * A lease bounds concurrent attempts; failures back off for 30s–5m. There is
 * no scheduled replay promise: an interrupted attempt resumes on a later visit.
 */
export async function scheduleCanonicalTenantRegistration(
  db: D1Database | undefined,
  hyperdrive: HyperdriveLike | undefined,
  tenantId: string,
  targetRef: string | undefined,
  waitUntil: ((work: Promise<unknown>) => void) | undefined,
  deps: CanonicalRegistrationDeps = {}
): Promise<CanonicalTenantState | "pending"> {
  if (!db || !tenantId.trim()) return "failed";
  // The target is nonsecret deployment metadata, never a generated DSN/host.
  if (
    !hyperdrive ||
    !targetRef ||
    !/^hyperdrive:[a-f0-9]{32}:platform\.tenants:v1$/.test(targetRef)
  )
    return "unbound";
  if (hasFreshCanonicalTenant(hyperdrive, tenantId, targetRef)) return "registered";
  try {
    const row = await read(db, tenantId);
    if (!row) return "failed";
    const previous = intent(row.metadata[KEY]);
    const now = Date.now();
    const sameTarget = previous?.target === targetRef;
    if (
      sameTarget &&
      ((previous.state === "pending" && previous.leaseUntil > now) || previous.retryAfter > now)
    )
      return "pending";
    const pending: Intent = {
      target: targetRef,
      attempt: crypto.randomUUID(),
      attempts:
        sameTarget && previous.state !== "completed" ? Math.min(previous.attempts + 1, 100) : 1,
      state: "pending",
      leaseUntil: waitUntil ? now + 60_000 : 0,
      retryAfter: 0,
    };
    if (!(await write(db, tenantId, row.raw, { ...row.metadata, [KEY]: pending })))
      return "pending";
    if (!waitUntil) return "pending";
    const execute = async () => {
      const state = await ensureCanonicalTenant(hyperdrive, { tenantId }, { ...deps, targetRef });
      // CAS against the current metadata preserves unrelated concurrent writes,
      // and a superseded attempt can never acknowledge a newer target/lease.
      for (let retry = 0; retry < 3; retry++) {
        const current = await read(db, tenantId);
        const active = current && intent(current.metadata[KEY]);
        if (!current || active?.attempt !== pending.attempt || active.target !== targetRef) return;
        const completed = state === "registered" || state === "created";
        const next: Intent = {
          ...pending,
          state: completed ? "completed" : "failed",
          leaseUntil: 0,
          retryAfter: completed
            ? 0
            : Date.now() + Math.min(30_000 * 2 ** (pending.attempts - 1), 300_000),
        };
        if (await write(db, tenantId, current.raw, { ...current.metadata, [KEY]: next })) return;
      }
    };
    waitUntil(execute().catch(() => undefined)); // Persisted lease makes interrupted acknowledgements retryable.
    return "pending";
  } catch {
    return "failed"; // Never start an untracked background attempt.
  }
}
