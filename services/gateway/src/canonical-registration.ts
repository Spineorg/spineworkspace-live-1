/**
 * Canonical-plane registration for One Access tenants and manual Work.
 *
 * The D1 edge plane (EDGE_PROJECTION_WRITE) serves the workbench; Neon is the
 * canonical Business Context Spine. Onboarding/entry register the tenant in
 * platform.tenants (idempotent, generic) and manual Work is written through
 * the governed canonical writer (createCanonicalSpineWriter) after its edge
 * projection. Neither path ever fails the user-facing request: a canonical
 * failure is reported as `pending`, never as success.
 */
import {
  createCanonicalSpineWriter,
  createCanonicalTenantRegistrar,
  type CanonicalEntityWrite,
  type CanonicalTenantRegistration,
  type CanonicalTenantRegistrationResult,
  type CanonicalWriteResult,
  type HyperdriveLike,
} from "./spine-postgres";

export type CanonicalTenantState = "registered" | "created" | "unbound" | "failed";

export interface CanonicalRegistrationDeps {
  registrar?: (
    registration: CanonicalTenantRegistration
  ) => Promise<CanonicalTenantRegistrationResult>;
  writer?: (write: CanonicalEntityWrite) => Promise<CanonicalWriteResult>;
  targetRef?: string;
}

/** Binding-scoped, short-lived memo. A new binding/runtime must revalidate. */
let registeredTenants = new WeakMap<object, Map<string, number>>();
const REGISTRATION_MEMO_MS = 5 * 60_000;
export function hasFreshCanonicalTenant(
  binding: object,
  tenantId: string,
  targetRef = ""
): boolean {
  const registeredAt = registeredTenants.get(binding)?.get(JSON.stringify([tenantId, targetRef]));
  return registeredAt !== undefined && Date.now() - registeredAt < REGISTRATION_MEMO_MS;
}

export function __resetCanonicalTenantMemoForTests(): void {
  registeredTenants = new WeakMap();
}

export async function ensureCanonicalTenant(
  hyperdrive: HyperdriveLike | undefined,
  registration: CanonicalTenantRegistration,
  deps: CanonicalRegistrationDeps = {}
): Promise<CanonicalTenantState> {
  const tenantId = registration.tenantId?.trim();
  if (!tenantId) return "failed";
  const binding = hyperdrive ?? deps.registrar;
  if (binding && hasFreshCanonicalTenant(binding, tenantId, deps.targetRef)) return "registered";
  const registrar =
    deps.registrar ?? (hyperdrive ? createCanonicalTenantRegistrar(hyperdrive) : undefined);
  if (!registrar) return "unbound";
  try {
    const result = await registrar({ ...registration, tenantId });
    if (binding) {
      const tenants = registeredTenants.get(binding) ?? new Map<string, number>();
      tenants.set(JSON.stringify([tenantId, deps.targetRef ?? ""]), Date.now());
      registeredTenants.set(binding, tenants);
    }
    return result.created ? "created" : "registered";
  } catch (err) {
    console.error(
      JSON.stringify({
        level: "error",
        code: "canonical_tenant_registration_failed",
        tenantId,
        detail: err instanceof Error ? err.message : String(err),
      })
    );
    return "failed";
  }
}

export interface ManualWorkCanonicalInput {
  workId: string;
  tenantId: string;
  workspaceId: string;
  title: string;
  objective: string | null;
  dueDate: string | null;
  ownerId: string;
  createdBy: string;
  status: string;
  createdAt: string;
}

export function manualWorkCanonicalWrite(work: ManualWorkCanonicalInput): CanonicalEntityWrite {
  const payload = {
    work_id: work.workId,
    title: work.title,
    objective: work.objective,
    status: work.status,
    owner_id: work.ownerId,
    initiator: work.createdBy,
    current_holder: work.ownerId,
    workspace_id: work.workspaceId,
    due_at: work.dueDate,
    source: "manual",
    created_at: work.createdAt,
  };
  return {
    canonicalId: work.workId,
    entityType: "work",
    tenantId: work.tenantId,
    name: work.title,
    status: work.status,
    payload,
    canonicalFields: {
      title: work.title,
      status: work.status,
      owner_id: work.ownerId,
      workspace_id: work.workspaceId,
    },
    sourceConnector: "manual",
    sourceRecordId: work.workId,
    evidenceRefs: [],
    actor: { type: "human", id: work.createdBy, connector: null },
    correlationId: `corr-${work.workId}`,
  };
}

export type ManualWorkCanonicalResult =
  | { state: "written"; version: number; deduplicated: boolean; tenant: CanonicalTenantState }
  | { state: "pending"; reason: string; tenant: CanonicalTenantState }
  | { state: "unbound"; reason: "HYPERDRIVE_UNBOUND"; tenant: CanonicalTenantState };

/**
 * Write a manual Work through the canonical Neon writer. The tenant is
 * registered first (FK prerequisite for the canonical plane).
 */
export async function persistManualWorkCanonical(
  hyperdrive: HyperdriveLike | undefined,
  work: ManualWorkCanonicalInput,
  deps: CanonicalRegistrationDeps = {}
): Promise<ManualWorkCanonicalResult> {
  const tenant = await ensureCanonicalTenant(hyperdrive, { tenantId: work.tenantId }, deps);
  const writer = deps.writer ?? (hyperdrive ? createCanonicalSpineWriter(hyperdrive) : undefined);
  if (!writer) return { state: "unbound", reason: "HYPERDRIVE_UNBOUND", tenant };
  try {
    const result = await writer(manualWorkCanonicalWrite(work));
    return { state: "written", version: result.version, deduplicated: result.deduplicated, tenant };
  } catch (err) {
    const reason = err instanceof Error ? err.message : String(err);
    console.error(
      JSON.stringify({
        level: "error",
        code: "canonical_work_write_failed",
        tenantId: work.tenantId,
        workId: work.workId,
        detail: reason,
      })
    );
    return { state: "pending", reason, tenant };
  }
}
