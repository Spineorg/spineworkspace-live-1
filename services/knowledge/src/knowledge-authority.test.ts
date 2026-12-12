import { afterEach, describe, expect, it, vi } from "vitest";
import { resolveKnowledgeAuthority } from "./knowledge-authority";
import { decisionRequest, sqliteFixture } from "./test/triage-fixture";

const fixtures: ReturnType<typeof sqliteFixture>[] = [];
function fixture() {
  const value = sqliteFixture();
  fixtures.push(value);
  return value;
}
afterEach(() => {
  fixtures.splice(0).forEach((value) => value.db.close());
  vi.restoreAllMocks();
});

describe("Knowledge private-hop authority (real SQLite)", () => {
  it("resolves a verified Gateway actor against current membership and workspace", async () => {
    const f = fixture();
    expect(await resolveKnowledgeAuthority(decisionRequest(), f.env)).toEqual({
      ok: true,
      authority: {
        tenantId: "tenant-a",
        userId: "user-a",
        workspaceId: "workspace-a",
        role: "member",
      },
    });
  });
  it.each(["", "forged"])("rejects private assertion %s before reading any data", async (value) => {
    const f = fixture();
    const prepare = vi.spyOn(f.DB, "prepare");
    expect(
      await resolveKnowledgeAuthority(
        decisionRequest(undefined, undefined, {
          "x-iw-gateway-auth": value,
          "x-user-role": "owner",
        }),
        f.env
      )
    ).toMatchObject({ ok: false, status: 401 });
    expect(prepare).not.toHaveBeenCalled();
  });
  it("rejects an untrusted marker even when a private credential is presented", async () => {
    const f = fixture();
    expect(
      await resolveKnowledgeAuthority(
        decisionRequest(undefined, undefined, { "cf-worker": "other-worker" }),
        f.env
      )
    ).toMatchObject({ ok: false, status: 401 });
  });
  it("supports managed secrets and denies unavailable authority", async () => {
    const f = fixture();
    expect(
      (
        await resolveKnowledgeAuthority(decisionRequest(), {
          ...f.env,
          GATEWAY_CONNECTOR_AUTH_SECRET: { get: async () => "fixture-private-assertion" },
        })
      ).ok
    ).toBe(true);
    expect(
      await resolveKnowledgeAuthority(decisionRequest(), {
        ...f.env,
        GATEWAY_CONNECTOR_AUTH_SECRET: {
          get: async () => {
            throw new Error("unavailable");
          },
        },
      })
    ).toMatchObject({ ok: false, status: 503 });
  });
  it.each([
    "UPDATE tenant_users SET status='inactive'",
    "UPDATE tenant_users SET principal_id='different-user'",
    "UPDATE tenant_users SET tenant_id='different-tenant'",
    "UPDATE workspaces SET tenant_id='different-tenant'",
    "DELETE FROM workspaces",
    "UPDATE tenant_users SET role='host'",
  ])("fails closed after authority changes: %s", async (mutation) => {
    const f = fixture();
    f.db.exec(mutation);
    expect(await resolveKnowledgeAuthority(decisionRequest(), f.env)).toMatchObject({
      ok: false,
      status: 403,
    });
  });
  it("separates read membership from source review permission", async () => {
    const f = fixture();
    f.db.exec("UPDATE tenant_users SET role='viewer'");
    expect((await resolveKnowledgeAuthority(decisionRequest(), f.env)).ok).toBe(true);
    expect(await resolveKnowledgeAuthority(decisionRequest(), f.env, "review")).toMatchObject({
      ok: false,
      status: 403,
    });
  });
  it("requires resolved workspace and fails closed on a missing authority table", async () => {
    const f = fixture();
    expect(
      await resolveKnowledgeAuthority(
        decisionRequest(undefined, undefined, { "x-workspace-id": "" }),
        f.env
      )
    ).toMatchObject({ ok: false, status: 403 });
    f.db.exec("DROP TABLE tenant_users");
    expect(await resolveKnowledgeAuthority(decisionRequest(), f.env)).toMatchObject({
      ok: false,
      status: 503,
    });
  });
});
