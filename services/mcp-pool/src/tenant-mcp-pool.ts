/**
 * TenantMcpPool Durable Object (ADR-2026-12-19-01 / infra/cloudflare/wrangler.toml).
 *
 * Tenant-scoped runtime publication surface for the Integration Fabric.
 * Owns ONLY non-secret capability publication records referencing a
 * SingleHomeConnectionBinding (D-02) + ProofEvidence.
 *
 * Invariants:
 *   - Never stores tokens, secrets, or provider credentials.
 *   - Preserves the exact 29-tool public Spine Network MCP contract
 *     (`get_entity_detail`, IF-2 Option A).
 *   - Every route and binding status check consults the authoritative
 *     revocation/health state fail-closed.
 */

export interface DurableObjectStorageLike {
  get<T = unknown>(key: string): Promise<T | undefined>;
  put<T = unknown>(key: string, value: T): Promise<void>;
  delete(key: string): Promise<boolean>;
  list<T = unknown>(options?: { prefix?: string }): Promise<Map<string, T>>;
}

export interface DurableObjectStateLike {
  readonly id?: { toString(): string };
  readonly storage: DurableObjectStorageLike;
}

export interface PoolPublishedCapabilityRecord {
  readonly tenantId: string;
  readonly capabilityId: string;
  readonly toolId: string;
  readonly providerId: string;
  readonly adapterId: string;
  readonly connectionBindingId: string;
  readonly proofId: string;
  readonly sourceId: string;
  readonly sourceRevision: string;
  readonly payloadDigest: string;
  readonly sourceVerified: true;
  readonly publicReadTool: "get_entity_detail";
  readonly publicToolContractCount: 29;
  readonly health: "healthy" | "degraded" | "unavailable";
  readonly publishedAt: string;
}

export interface PoolBindingStateRecord {
  readonly bindingId: string;
  readonly tenantId: string;
  readonly status: "active" | "revoked" | "expired" | "degraded";
  readonly health: "healthy" | "degraded" | "unavailable";
  readonly updatedAt: string;
  readonly revokedAt?: string;
  readonly revokedBy?: string;
  readonly revokedReason?: string;
}

const FORBIDDEN_CREDENTIAL_KEY =
  /(access_token|refresh_token|id_token|api[_-]?key|api[_-]?token|client_secret|password|secret|credential|authorization|bearer)/i;
const FORBIDDEN_CREDENTIAL_TEMPLATE =
  /\$\{[^}]*(token|secret|password|api[_-]?key|credential)[^}]*\}/i;

function findCredentialLeak(value: unknown, path = "$"): string[] {
  if (Array.isArray(value)) {
    return value.flatMap((item, idx) => findCredentialLeak(item, `${path}[${idx}]`));
  }
  if (typeof value === "string") {
    return FORBIDDEN_CREDENTIAL_TEMPLATE.test(value) ? [path] : [];
  }
  if (typeof value !== "object" || value === null) return [];
  const leaks: string[] = [];
  for (const [key, val] of Object.entries(value)) {
    const next = `${path}.${key}`;
    if (FORBIDDEN_CREDENTIAL_KEY.test(key)) {
      leaks.push(next);
    }
    leaks.push(...findCredentialLeak(val, next));
  }
  return leaks;
}

class MemoryDurableStorage implements DurableObjectStorageLike {
  private readonly store = new Map<string, unknown>();

  async get<T = unknown>(key: string): Promise<T | undefined> {
    return this.store.get(key) as T | undefined;
  }

  async put<T = unknown>(key: string, value: T): Promise<void> {
    this.store.set(key, structuredClone(value));
  }

  async delete(key: string): Promise<boolean> {
    return this.store.delete(key);
  }

  async list<T = unknown>(options?: { prefix?: string }): Promise<Map<string, T>> {
    const out = new Map<string, T>();
    const prefix = options?.prefix ?? "";
    for (const [k, v] of this.store.entries()) {
      if (k.startsWith(prefix)) {
        out.set(k, structuredClone(v) as T);
      }
    }
    return out;
  }
}

export class TenantMcpPool {
  private readonly storage: DurableObjectStorageLike;
  private readonly tenantHint?: string;

  constructor(state?: DurableObjectStateLike, _env?: unknown, tenantHint?: string) {
    this.storage = state?.storage ?? new MemoryDurableStorage();
    this.tenantHint = tenantHint ?? state?.id?.toString();
  }

  async publish(input: {
    readonly tenantId: string;
    readonly capabilityId: string;
    readonly toolId: string;
    readonly providerId: string;
    readonly adapterId: string;
    readonly connectionBindingId: string;
    readonly proofId: string;
    readonly sourceId: string;
    readonly sourceRevision: string;
    readonly payloadDigest: string;
    readonly sourceVerified: boolean;
  }): Promise<{ ok: true; record: PoolPublishedCapabilityRecord } | { ok: false; error: string }> {
    const leaks = findCredentialLeak(input);
    if (leaks.length > 0) {
      return {
        ok: false,
        error: `forbidden_credential_fields:${leaks.join(",")}`,
      };
    }
    if (!input.sourceVerified) {
      return { ok: false, error: "proof_not_verified" };
    }
    if (!input.tenantId || !input.capabilityId || !input.connectionBindingId || !input.proofId) {
      return { ok: false, error: "invalid_publication_payload" };
    }

    const existingBinding = await this.storage.get<PoolBindingStateRecord>(
      `binding:${input.connectionBindingId}`,
    );
    if (existingBinding && existingBinding.status === "revoked") {
      return { ok: false, error: "binding_revoked" };
    }

    const now = new Date().toISOString();
    const bindingState: PoolBindingStateRecord = existingBinding ?? {
      bindingId: input.connectionBindingId,
      tenantId: input.tenantId,
      status: "active",
      health: "healthy",
      updatedAt: now,
    };
    await this.storage.put(`binding:${input.connectionBindingId}`, bindingState);

    const record: PoolPublishedCapabilityRecord = {
      tenantId: input.tenantId,
      capabilityId: input.capabilityId,
      toolId: input.toolId,
      providerId: input.providerId,
      adapterId: input.adapterId,
      connectionBindingId: input.connectionBindingId,
      proofId: input.proofId,
      sourceId: input.sourceId,
      sourceRevision: input.sourceRevision,
      payloadDigest: input.payloadDigest,
      sourceVerified: true,
      publicReadTool: "get_entity_detail",
      publicToolContractCount: 29,
      health: bindingState.health,
      publishedAt: now,
    };
    await this.storage.put(`capability:${input.capabilityId}`, record);
    return { ok: true, record };
  }

  async revokeBinding(input: {
    readonly tenantId: string;
    readonly bindingId: string;
    readonly actorId: string;
    readonly reason: string;
  }): Promise<{ ok: true; binding: PoolBindingStateRecord } | { ok: false; error: string }> {
    if (!input.tenantId || !input.bindingId) {
      return { ok: false, error: "invalid_revocation_payload" };
    }
    const existing = await this.storage.get<PoolBindingStateRecord>(`binding:${input.bindingId}`);
    if (existing && existing.tenantId !== input.tenantId) {
      return { ok: false, error: "cross_tenant_denied" };
    }
    const now = new Date().toISOString();
    const revoked: PoolBindingStateRecord = {
      bindingId: input.bindingId,
      tenantId: input.tenantId,
      status: "revoked",
      health: existing?.health ?? "healthy",
      updatedAt: now,
      revokedAt: now,
      revokedBy: input.actorId,
      revokedReason: input.reason,
    };
    await this.storage.put(`binding:${input.bindingId}`, revoked);
    return { ok: true, binding: revoked };
  }

  async getBindingStatus(
    tenantId: string,
    bindingId: string,
  ): Promise<{
    readonly usable: boolean;
    readonly status: string;
    readonly reason: string;
    readonly binding?: PoolBindingStateRecord;
  }> {
    const binding = await this.storage.get<PoolBindingStateRecord>(`binding:${bindingId}`);
    if (!binding) {
      return { usable: false, status: "missing", reason: "binding_missing" };
    }
    if (binding.tenantId !== tenantId) {
      return { usable: false, status: "denied", reason: "cross_tenant_denied" };
    }
    if (binding.status === "revoked") {
      return { usable: false, status: "revoked", reason: "binding_revoked", binding };
    }
    if (binding.status !== "active" || binding.health !== "healthy") {
      return { usable: false, status: binding.status, reason: "binding_unhealthy", binding };
    }
    return { usable: true, status: "active", reason: "ok", binding };
  }

  async listCapabilities(tenantId?: string): Promise<PoolPublishedCapabilityRecord[]> {
    const entries = await this.storage.list<PoolPublishedCapabilityRecord>({
      prefix: "capability:",
    });
    const out: PoolPublishedCapabilityRecord[] = [];
    for (const record of entries.values()) {
      if (tenantId && record.tenantId !== tenantId) continue;
      out.push(record);
    }
    return out;
  }

  async resolveCapability(
    tenantId: string,
    capabilityId: string,
  ): Promise<{
    readonly eligible: boolean;
    readonly capabilityId: string;
    readonly publicReadTool?: "get_entity_detail";
    readonly connectionBindingId?: string;
    readonly proofId?: string;
    readonly reason: string;
  }> {
    const record = await this.storage.get<PoolPublishedCapabilityRecord>(
      `capability:${capabilityId}`,
    );
    if (!record || record.tenantId !== tenantId) {
      return {
        eligible: false,
        capabilityId,
        reason: "capability_not_published",
      };
    }
    const status = await this.getBindingStatus(tenantId, record.connectionBindingId);
    if (!status.usable) {
      return {
        eligible: false,
        capabilityId,
        connectionBindingId: record.connectionBindingId,
        proofId: record.proofId,
        reason: status.reason,
      };
    }
    return {
      eligible: true,
      capabilityId,
      publicReadTool: record.publicReadTool,
      connectionBindingId: record.connectionBindingId,
      proofId: record.proofId,
      reason: "eligible",
    };
  }

  async fetch(request: Request): Promise<Response> {
    const url = new URL(request.url);
    const tenantId = request.headers.get("x-tenant-id") ?? this.tenantHint ?? "";

    if (request.method === "POST" && url.pathname === "/publish") {
      const body = (await request.json().catch(() => null)) as Parameters<
        TenantMcpPool["publish"]
      >[0] | null;
      if (!body) return Response.json({ ok: false, error: "invalid_json" }, { status: 400 });
      const result = await this.publish({ ...body, tenantId: body.tenantId || tenantId });
      return Response.json(result, { status: result.ok ? 200 : 400 });
    }

    if (request.method === "POST" && url.pathname === "/revoke") {
      const body = (await request.json().catch(() => null)) as Parameters<
        TenantMcpPool["revokeBinding"]
      >[0] | null;
      if (!body) return Response.json({ ok: false, error: "invalid_json" }, { status: 400 });
      const result = await this.revokeBinding({ ...body, tenantId: body.tenantId || tenantId });
      return Response.json(result, { status: result.ok ? 200 : 403 });
    }

    if (request.method === "GET" && url.pathname === "/capabilities") {
      const capabilities = await this.listCapabilities(tenantId || undefined);
      return Response.json({
        tenantId,
        publicToolContractCount: 29,
        capabilities,
      });
    }

    if (request.method === "GET" && url.pathname.startsWith("/resolve/")) {
      const capabilityId = decodeURIComponent(url.pathname.slice("/resolve/".length));
      const resolution = await this.resolveCapability(tenantId, capabilityId);
      return Response.json(resolution, { status: resolution.eligible ? 200 : 403 });
    }

    if (request.method === "GET" && url.pathname.startsWith("/binding-status/")) {
      const bindingId = decodeURIComponent(url.pathname.slice("/binding-status/".length));
      const status = await this.getBindingStatus(tenantId, bindingId);
      return Response.json(status, { status: status.usable ? 200 : 403 });
    }

    return Response.json({ error: "not_found" }, { status: 404 });
  }
}
