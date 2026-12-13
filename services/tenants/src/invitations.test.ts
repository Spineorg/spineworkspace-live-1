import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { SQLInputValue } from "node:sqlite";
import { acceptInvitation, previewInvitation } from "./invitations";
const DatabaseSync = process.getBuiltinModule("node:sqlite")
  ?.DatabaseSync as typeof import("node:sqlite").DatabaseSync;
describe.skipIf(!DatabaseSync)("durable invitation acceptance", () => {
  let raw: InstanceType<typeof DatabaseSync>, db: D1Database, beforeWrite: (() => void) | undefined;
  const token = "invitation-token-1",
    principalId = "user-verified",
    verifiedEmail = "invitee@example.test";
  beforeEach(() => {
    raw = new DatabaseSync(":memory:");
    raw.exec(
      `CREATE TABLE tenants(id TEXT PRIMARY KEY,name TEXT,status TEXT);CREATE TABLE tenant_users(id TEXT PRIMARY KEY,tenant_id TEXT,principal_id TEXT,email TEXT,name TEXT,role TEXT,status TEXT,metadata TEXT,updated_at TEXT);CREATE TABLE membership_audit(id TEXT PRIMARY KEY,tenant_id TEXT,principal_id TEXT,actor_id TEXT,action TEXT,subject_id TEXT,decision TEXT,reason TEXT,policy_version TEXT,correlation_id TEXT,evidence_json TEXT,created_at TEXT);INSERT INTO tenants VALUES('tenant-a','Invited organization','active');`
    );
    raw
      .prepare(
        "INSERT INTO tenant_users VALUES('membership-a','tenant-a','placeholder',?,'Invitee','member','invited',?,'initial')"
      )
      .run(
        verifiedEmail,
        JSON.stringify({
          invitation_token: token,
          invitation_expires_at: new Date(Date.now() + 3600000).toISOString(),
        })
      );
    beforeWrite = undefined;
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
        beforeWrite?.();
        raw.exec("BEGIN");
        try {
          const result = [];
          for (const item of statements) result.push(await item.run());
          raw.exec("COMMIT");
          return result;
        } catch (error) {
          raw.exec("ROLLBACK");
          throw error;
        }
      },
    } as unknown as D1Database;
  });
  afterEach(() => raw.close());
  const input = () => ({ db, token, principalId, verifiedEmail, policyVersion: "membership.v1" });
  const reviewed = async (overrides: Partial<ReturnType<typeof input>> = {}) => {
    const data = { ...input(), ...overrides };
    const preview = await previewInvitation(data);
    return { ...data, reviewHash: preview.ok ? preview.invitation.reviewHash : undefined };
  };
  const membership = () => raw.prepare("SELECT * FROM tenant_users").get()!;
  const audits = () => raw.prepare("SELECT * FROM membership_audit").all();
  it("previews only the matching identity without activating membership", async () => {
    expect(await previewInvitation(input())).toMatchObject({
      ok: true,
      invitation: { tenantId: "tenant-a", tenantName: "Invited organization", accepted: false },
    });
    expect(membership().status).toBe("invited");
    expect(audits()).toHaveLength(0);
  });
  it("atomically binds principal and audit, removes raw token and independently reads membership", async () => {
    const result = await acceptInvitation(await reviewed());
    expect(result).toMatchObject({
      ok: true,
      membership: { tenantId: "tenant-a", principalId, status: "active" },
    });
    const metadata = JSON.parse(String(membership().metadata));
    expect(metadata.invitation_token).toBeUndefined();
    expect(metadata.invitation_expires_at).toBeUndefined();
    expect(metadata.invitation_acceptance.tokenHash).toMatch(/^[a-f0-9]{64}$/);
    expect(audits()).toHaveLength(1);
    expect(audits()[0].action).toBe("invitation.accepted");
  });
  it("rejects a different verified email and audits the denied acceptance", async () => {
    expect(
      await acceptInvitation({ ...input(), verifiedEmail: "another@example.test" })
    ).toMatchObject({ ok: false, code: "invitation_email_mismatch" });
    expect(membership().status).toBe("invited");
    expect(audits()[0].action).toBe("invitation.rejected");
  });
  it("matches the invited address case-insensitively", async () => {
    expect(
      await acceptInvitation(await reviewed({ verifiedEmail: "Invitee@Example.Test" }))
    ).toMatchObject({ ok: true });
  });
  it("rejects expired, missing-email and unknown-token requests", async () => {
    expect(await acceptInvitation({ ...input(), verifiedEmail: "" })).toMatchObject({
      ok: false,
      status: 401,
    });
    expect(await acceptInvitation({ ...input(), token: "foreign" })).toMatchObject({
      ok: false,
      status: 404,
    });
    raw
      .prepare("UPDATE tenant_users SET metadata=?")
      .run(
        JSON.stringify({
          invitation_token: token,
          invitation_expires_at: new Date(Date.now() - 1000).toISOString(),
        })
      );
    expect(await acceptInvitation(await reviewed())).toMatchObject({ ok: false, status: 410 });
  });
  it("replays an accepted invitation for the exact original principal without a second audit", async () => {
    const first = await acceptInvitation(await reviewed());
    expect(await acceptInvitation(await reviewed())).toEqual(first);
    expect(await previewInvitation(input())).toMatchObject({
      ok: true,
      invitation: { accepted: true },
    });
    expect(audits()).toHaveLength(1);
    expect(await acceptInvitation({ ...input(), principalId: "other-principal" })).toMatchObject({
      ok: false,
      status: 409,
    });
  });
  it("does not restore a membership revoked after acceptance", async () => {
    await acceptInvitation(await reviewed());
    raw.exec("UPDATE tenant_users SET status='revoked'");
    expect(await acceptInvitation(await reviewed())).toMatchObject({ ok: false, status: 409 });
    expect(membership().status).toBe("revoked");
  });
  it.each(["tenant", "expiry", "metadata", "role", "name"])(
    "fences %s changes at the write boundary",
    async (reason) => {
      beforeWrite = () => {
        if (reason === "tenant") raw.exec("UPDATE tenants SET status='suspended'");
        else if (reason === "role") raw.exec("UPDATE tenant_users SET role='owner'");
        else if (reason === "name") raw.exec("UPDATE tenants SET name='Changed organization'");
        else
          raw
            .prepare("UPDATE tenant_users SET metadata=?")
            .run(
              JSON.stringify({
                invitation_token: reason === "metadata" ? "replaced" : token,
                invitation_expires_at: new Date(
                  Date.now() + (reason === "expiry" ? -1000 : 3600000)
                ).toISOString(),
              })
            );
      };
      expect(await acceptInvitation(await reviewed())).toMatchObject({
        ok: false,
        code: "invitation_changed",
      });
      expect(membership().status).toBe("invited");
      expect(audits()).toHaveLength(0);
    }
  );
  it("rejects changed role between displayed review and explicit acceptance", async () => {
    const displayed = await reviewed();
    raw.exec("UPDATE tenant_users SET role='owner'");
    expect(await acceptInvitation(displayed)).toMatchObject({
      ok: false,
      code: "invitation_changed",
    });
    expect(membership().status).toBe("invited");
  });
  it("requires an exact reviewed digest", async () => {
    expect(await acceptInvitation(input())).toMatchObject({ ok: false, status: 409 });
    expect(membership().status).toBe("invited");
  });
  it("rejects suspended tenant before preview or mutation", async () => {
    raw.exec("UPDATE tenants SET status='suspended'");
    expect(await previewInvitation(input())).toMatchObject({ ok: false, status: 404 });
    expect(await acceptInvitation(await reviewed())).toMatchObject({ ok: false, status: 404 });
  });
  it("rolls back membership when its audit write fails", async () => {
    raw.exec(
      "CREATE TRIGGER fail_audit BEFORE INSERT ON membership_audit BEGIN SELECT RAISE(ABORT,'fixture audit failure'); END"
    );
    expect(await acceptInvitation(await reviewed())).toMatchObject({ ok: false, status: 503 });
    expect(membership().status).toBe("invited");
  });
  it("does not return success without independent current audit readback", async () => {
    await acceptInvitation(await reviewed());
    raw.exec("DELETE FROM membership_audit");
    expect(await acceptInvitation(await reviewed())).toMatchObject({ ok: false, status: 503 });
  });
  it("fences simultaneous acceptance and leaves a single membership/audit", async () => {
    const result = await Promise.all([
      acceptInvitation(await reviewed()),
      acceptInvitation(await reviewed()),
    ]);
    expect(result.some((item) => item.ok)).toBe(true);
    expect(new Set(result.flatMap((item) => (item.ok ? [item.auditId] : []))).size).toBe(1);
    expect(audits()).toHaveLength(1);
    expect(membership().principal_id).toBe(principalId);
  });
});
