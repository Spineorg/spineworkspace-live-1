import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { SQLInputValue } from "node:sqlite";
import { handleMembershipRecovery, RECOVERY_ACTION, RECOVERY_SCHEMA, recoveryKeyFingerprint } from "./membership-recovery";
import { acceptInvitation, previewInvitation } from "./invitations";

const deps = vi.hoisted(() => ({ verify: vi.fn() }));
vi.mock("@spineworkspace/types", async (original) => ({
  ...(await original<typeof import("@spineworkspace/types")>()),
  verifyNeonAuthJwt: deps.verify,
}));

const DatabaseSync = process.getBuiltinModule("node:sqlite")?.DatabaseSync as typeof import("node:sqlite").DatabaseSync;
const PRINCIPAL = "4b1d7e2a-0000-4000-8000-000000000001";
const EMAIL = "founder@example.test";
const LEGACY_A = "U3KpLegacyOwnerA";
const LEGACY_B = "U3KiLegacyOwnerB";

const b64url = (bytes: Uint8Array) =>
  btoa(String.fromCharCode(...bytes)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");

describe.skipIf(!DatabaseSync)("one-time membership recovery", () => {
  let raw: InstanceType<typeof DatabaseSync>, db: D1Database, keys: CryptoKeyPair, publicKey: string;

  beforeEach(async () => {
    raw = new DatabaseSync(":memory:");
    raw.exec(`
      CREATE TABLE tenants (id TEXT PRIMARY KEY, name TEXT, status TEXT);
      CREATE TABLE tenant_users (id TEXT PRIMARY KEY, tenant_id TEXT NOT NULL, principal_id TEXT, email TEXT,
        name TEXT, role TEXT, status TEXT, metadata TEXT DEFAULT '{}', created_at TEXT, updated_at TEXT);
      CREATE UNIQUE INDEX idx_tenant_users_tenant_principal ON tenant_users(tenant_id, principal_id);
      CREATE TABLE membership_audit (id TEXT PRIMARY KEY, tenant_id TEXT NOT NULL, principal_id TEXT NOT NULL,
        actor_id TEXT NOT NULL, action TEXT NOT NULL, subject_id TEXT, decision TEXT NOT NULL, reason TEXT,
        policy_version TEXT NOT NULL, correlation_id TEXT, evidence_json TEXT NOT NULL DEFAULT '{}', created_at TEXT NOT NULL);
      INSERT INTO tenants VALUES ('tenant-a', 'Spine Fixture', 'active'), ('tenant-b', 'Customer Fixture', 'active');
      INSERT INTO tenant_users VALUES ('legacy-a', 'tenant-a', '${LEGACY_A}', '${EMAIL}', 'Legacy', 'owner', 'active', '{}', 'x', 'x');
      INSERT INTO tenant_users VALUES ('legacy-b', 'tenant-b', '${LEGACY_B}', 'other@example.test', 'Legacy', 'owner', 'active', '{}', 'x', 'x');
    `);
    const statement = (sql: string, values: SQLInputValue[] = []) => ({
      bind: (...input: SQLInputValue[]) => statement(sql, input),
      async first() {
        return raw.prepare(sql).get(...values) ?? null;
      },
      async all() {
        return { success: true, results: raw.prepare(sql).all(...values) };
      },
      async run() {
        const result = raw.prepare(sql).run(...values);
        return { success: true, meta: { changes: Number(result.changes) } };
      },
    });
    db = {
      prepare: (sql: string) => statement(sql),
      async batch(statements: { run: () => Promise<unknown> }[]) {
        raw.exec("BEGIN");
        try {
          const results = [];
          for (const item of statements) results.push(await item.run());
          raw.exec("COMMIT");
          return results;
        } catch (error) {
          raw.exec("ROLLBACK");
          throw error;
        }
      },
    } as unknown as D1Database;
    keys = (await crypto.subtle.generateKey({ name: "Ed25519" }, true, ["sign", "verify"])) as CryptoKeyPair;
    publicKey = b64url(new Uint8Array((await crypto.subtle.exportKey("raw", keys.publicKey)) as ArrayBuffer));
    deps.verify.mockReset().mockResolvedValue({ sub: PRINCIPAL, email: EMAIL, emailVerified: true });
  });
  afterEach(() => raw.close());

  const approval = (overrides: Record<string, unknown> = {}) => ({
    schema: RECOVERY_SCHEMA,
    action: RECOVERY_ACTION,
    operationId: "rec_2026-11-22-founder",
    principalId: PRINCIPAL,
    email: EMAIL,
    grants: [
      { tenantId: "tenant-a", role: "owner" },
      { tenantId: "tenant-b", role: "owner" },
    ],
    legacyOwners: [
      { tenantId: "tenant-a", principalId: LEGACY_A, reason: "Descope-era sign-in; Descope retired" },
      { tenantId: "tenant-b", principalId: LEGACY_B, reason: "Descope-era sign-in; Descope retired" },
    ],
    approvedBy: "Founder",
    issuedAt: new Date(Date.now() - 60_000).toISOString(),
    expiresAt: new Date(Date.now() + 3_600_000).toISOString(),
    ...overrides,
  });
  const signed = async (document: unknown, key: CryptoKey = keys.privateKey) => {
    const message = new TextEncoder().encode(JSON.stringify(document));
    const signature = new Uint8Array(await crypto.subtle.sign({ name: "Ed25519" }, key, message));
    return { approval: b64url(message), signature: b64url(signature) };
  };
  const call = async (body: unknown, headers: Record<string, string> = { authorization: "Bearer fixture.jwt" }, key = publicKey) =>
    handleMembershipRecovery(
      new Request("https://tenants/v1/recovery/memberships", { method: "POST", headers, body: JSON.stringify(body) }),
      { DB: db, NEON_AUTH_URL: "https://auth.fixture.test/neon", MEMBERSHIP_RECOVERY_PUBLIC_KEY: key }
    );
  const rows = () => raw.prepare("SELECT * FROM tenant_users ORDER BY id").all() as Array<Record<string, string>>;
  const audits = () => raw.prepare("SELECT * FROM membership_audit ORDER BY tenant_id").all() as Array<Record<string, string>>;

  it("does not exist without a configured public key", async () => {
    expect((await call(await signed(approval()), undefined, "")).status).toBe(404);
    expect(rows()).toHaveLength(2);
  });

  it("creates invited memberships and their audits atomically, leaving legacy owners untouched", async () => {
    const before = JSON.stringify(rows());
    const response = await call(await signed(approval()));
    expect(response.status).toBe(201);
    const body = (await response.json()) as { invitations: Array<{ tenantId: string; status: string; token: string }> };
    expect(body.invitations.map((i) => [i.tenantId, i.status])).toEqual([
      ["tenant-a", "invited"],
      ["tenant-b", "invited"],
    ]);
    const all = rows();
    expect(all.filter((row) => row.id.startsWith("legacy-"))).toEqual(JSON.parse(before));
    const invited = all.filter((row) => row.status === "invited");
    expect(invited.map((row) => [row.tenant_id, row.role, row.email])).toEqual([
      ["tenant-a", "owner", EMAIL],
      ["tenant-b", "owner", EMAIL],
    ]);
    const fingerprint = await recoveryKeyFingerprint(
      new Uint8Array((await crypto.subtle.exportKey("raw", keys.publicKey)) as ArrayBuffer)
    );
    const recorded = audits();
    expect(recorded).toHaveLength(2);
    for (const audit of recorded) {
      expect(audit).toMatchObject({
        principal_id: PRINCIPAL,
        actor_id: `recovery-key:${fingerprint}`,
        action: "membership.recovery_invited",
        decision: "allowed",
        reason: "signed_recovery_approval",
        correlation_id: "rec_2026-11-22-founder",
      });
      const evidence = JSON.parse(audit.evidence_json) as Record<string, unknown>;
      expect(evidence).toMatchObject({ operationId: "rec_2026-11-22-founder", approvedBy: "Founder", role: "owner" });
      expect(String(evidence.approvalHash)).toMatch(/^[0-9a-f]{64}$/);
      for (const invitation of body.invitations) expect(audit.evidence_json).not.toContain(invitation.token);
    }
  });

  it("activates only through the ordinary verified-email accept", async () => {
    const body = (await (await call(await signed(approval()))).json()) as {
      invitations: Array<{ tenantId: string; token: string }>;
    };
    const invitation = body.invitations.find((i) => i.tenantId === "tenant-b")!;
    const input = { db, token: invitation.token, principalId: PRINCIPAL, verifiedEmail: EMAIL, policyVersion: "membership.v1" };
    const preview = await previewInvitation(input);
    expect(preview.ok).toBe(true);
    const accepted = await acceptInvitation({
      ...input,
      reviewHash: preview.ok ? preview.invitation.reviewHash : undefined,
    });
    expect(accepted).toMatchObject({ ok: true, membership: { tenantId: "tenant-b", principalId: PRINCIPAL, status: "active" } });
    expect(rows().find((row) => row.id === "legacy-b")).toMatchObject({ principal_id: LEGACY_B, status: "active" });
    const wrongEmail = await previewInvitation({ ...input, token: body.invitations[0].token, verifiedEmail: "someone@example.test" });
    expect(wrongEmail.ok).toBe(false);
  });

  it("returns the recorded result for a replay and refuses any other use of the operation id", async () => {
    const first = await signed(approval());
    expect((await call(first)).status).toBe(201);
    const replay = await call(first);
    expect(replay.status).toBe(200);
    expect(((await replay.json()) as { replayed: boolean }).replayed).toBe(true);
    expect(rows()).toHaveLength(4);
    const reused = await call(await signed(approval({ approvedBy: "Someone else" })));
    expect(reused.status).toBe(409);
    expect(((await reused.json()) as { error: string }).error).toBe("recovery_operation_conflict");
    expect(audits()).toHaveLength(2);
  });

  it("rejects an approval signed by another key", async () => {
    const other = (await crypto.subtle.generateKey({ name: "Ed25519" }, true, ["sign", "verify"])) as CryptoKeyPair;
    const response = await call(await signed(approval(), other.privateKey));
    expect(response.status).toBe(403);
    expect(((await response.json()) as { error: string }).error).toBe("recovery_approval_rejected");
    expect(rows()).toHaveLength(2);
  });

  it("rejects a tampered approval", async () => {
    const body = await signed(approval());
    const tampered = new TextEncoder().encode(JSON.stringify(approval({ grants: [{ tenantId: "tenant-a", role: "owner" }, { tenantId: "tenant-b", role: "admin" }] })));
    expect((await call({ ...body, approval: b64url(tampered) })).status).toBe(403);
  });

  it.each([
    [{ sub: "someone-else", email: EMAIL, emailVerified: true }, 403],
    [{ sub: PRINCIPAL, email: "other@example.test", emailVerified: true }, 403],
    [{ sub: PRINCIPAL, email: EMAIL, emailVerified: false }, 403],
    [null, 401],
  ])("requires the approved principal's own verified credential (%j)", async (claims, status) => {
    deps.verify.mockResolvedValue(claims);
    expect((await call(await signed(approval()))).status).toBe(status);
    expect(rows()).toHaveLength(2);
  });

  it("does not accept a service assertion in place of the caller's credential", async () => {
    const response = await call(await signed(approval()), {
      authorization: "Bearer fixture.jwt",
      "x-iw-gateway-assertion": "forged",
    });
    expect(response.status).toBe(401);
  });

  it("refuses expired, overlong and loosely shaped approvals", async () => {
    expect((await call(await signed(approval({ expiresAt: new Date(Date.now() - 1000).toISOString(), issuedAt: new Date(Date.now() - 7_200_000).toISOString() })))).status).toBe(410);
    expect((await call(await signed(approval({ expiresAt: new Date(Date.now() + 30 * 3_600_000).toISOString() })))).status).toBe(400);
    expect((await call(await signed({ ...approval(), note: "extra" }))).status).toBe(400);
    expect((await call(await signed(approval({ email: "Founder@Example.test" })))).status).toBe(400);
    expect((await call(await signed(approval({ legacyOwners: [approval().legacyOwners[0]] })))).status).toBe(400);
    expect(rows()).toHaveLength(2);
  });

  it("refuses when the legacy-owner evidence does not match the tenant", async () => {
    const response = await call(
      await signed(
        approval({
          legacyOwners: [
            { tenantId: "tenant-a", principalId: LEGACY_A, reason: "retired" },
            { tenantId: "tenant-b", principalId: "not-an-owner", reason: "retired" },
          ],
        })
      )
    );
    expect(response.status).toBe(409);
    expect(((await response.json()) as { error: string }).error).toBe("recovery_evidence_mismatch");
    expect(rows()).toHaveLength(2);
    expect(audits()).toHaveLength(0);
  });

  it("refuses when the principal is already an active member", async () => {
    raw.exec(`INSERT INTO tenant_users VALUES ('member-a', 'tenant-a', '${PRINCIPAL}', '${EMAIL}', 'F', 'member', 'active', '{}', 'x', 'x')`);
    expect((await call(await signed(approval()))).status).toBe(409);
    expect(audits()).toHaveLength(0);
  });

  it("writes nothing when the audit cannot be recorded", async () => {
    raw.exec("DROP TABLE membership_audit");
    const response = await call(await signed(approval()));
    expect(response.status).toBe(503);
    expect(rows()).toHaveLength(2);
  });
});
