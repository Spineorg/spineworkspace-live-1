import { readFileSync } from "node:fs";
import { URL as NodeURL } from "node:url";
import { createHash } from "node:crypto";
import { DatabaseSync, type SQLInputValue } from "node:sqlite";
import { afterEach, describe, expect, it } from "vitest";
import { digestContextRequestBody } from "@spineworkspace/context-contracts";
import app from "./index";
import { assertionFor, TEST_ASSERTION_SECRET } from "./test-harness";
import type { Env } from "./context";

const base = "/v1/tenants/tenant-a/workspaces/workspace-a/configuration";
const databases: DatabaseSync[] = [];
afterEach(() => databases.splice(0).forEach((db) => db.close()));
const hash = (value: unknown) => createHash("sha256").update(JSON.stringify(value)).digest("hex");
type OwnerBody = {
  revision: string;
  state?: string;
  applied?: boolean;
  payloadHash: string;
  configuration: { payloadHash: string };
};
const read = async (response: Response): Promise<OwnerBody> => (await response.json()) as OwnerBody;

function fixture() {
  const raw = new DatabaseSync(":memory:");
  databases.push(raw);
  raw.exec(
    readFileSync(new NodeURL("../migrations/0001_init_tenants.sql", import.meta.url), "utf8")
  );
  raw.exec("ALTER TABLE tenant_users ADD COLUMN principal_id TEXT");
  raw.exec(
    "INSERT INTO workspaces (id,tenant_id,name,settings) VALUES ('workspace-a','tenant-a','Before','{\"unrelated\":true}'), ('workspace-b','tenant-b','Other','{}')"
  );
  raw.exec(
    "INSERT INTO tenant_users (id,tenant_id,email,principal_id,role,status) VALUES ('member-a','tenant-a','test@example.com','user-a','admin','active')"
  );
  const db = {
    prepare(sql: string) {
      return {
        bind(...args: SQLInputValue[]) {
          const stmt = raw.prepare(sql);
          return {
            first: async () => stmt.get(...args) ?? null,
            all: async () => ({ results: stmt.all(...args) }),
            run: async () => ({
              success: true,
              meta: { changes: Number(stmt.run(...args).changes) },
            }),
          };
        },
      };
    },
  } as unknown as D1Database;
  const env = {
    DB: db,
    ENVIRONMENT: "test",
    CONTEXT_GATEWAY_ASSERTION_SECRET: TEST_ASSERTION_SECRET,
  } as Env;
  async function request(
    operation: "observed" | "apply",
    body?: unknown,
    options: {
      path?: string;
      assertionPath?: string;
      tenant?: string;
      assertionBody?: string;
      noAuth?: boolean;
    } = {}
  ) {
    const path = options.path ?? `${base}/${operation}`;
    const method = operation === "apply" ? "POST" : "GET";
    const text = body === undefined ? "" : JSON.stringify(body);
    const assertion = await assertionFor(options.tenant ?? "tenant-a", "user-a", {
      method,
      path: options.assertionPath ?? path,
      bodyDigest: await digestContextRequestBody(options.assertionBody ?? text),
    });
    return app.request(
      path,
      {
        method,
        headers: {
          "content-type": "application/json",
          "x-tenant-id": options.tenant ?? "tenant-a",
          ...(!options.noAuth ? { "x-iw-gateway-assertion": assertion } : {}),
        },
        ...(body !== undefined ? { body: text } : {}),
      },
      env
    );
  }
  async function apply(name: string, version = 1, expectedRevision?: string) {
    const revision = expectedRevision ?? (await read(await request("observed"))).revision;
    const payload = { workspace: { name } };
    const body = {
      versionId: `cfg-${version}`,
      version,
      payload,
      payloadHash: hash(payload),
      expectedRevision: revision,
    };
    return { response: await request("apply", body), body };
  }
  return { raw, request, apply };
}

describe("workspace configuration owner (real SQLite workspace rows)", () => {
  it("applies metadata, preserves other settings, and reads actual state independently", async () => {
    const f = fixture();
    const before = await read(await f.request("observed"));
    expect(before.state).toBe("unmanaged");
    const { response } = await f.apply("After");
    const acknowledgement = await read(response);
    expect(response.status).toBe(200);
    expect(acknowledgement.applied).toBe(true);
    expect(acknowledgement.state).toBeUndefined();
    const row = f.raw.prepare("SELECT name,settings FROM workspaces WHERE id='workspace-a'").get()!;
    expect(row.name).toBe("After");
    expect(JSON.parse(String(row.settings)).unrelated).toBe(true);
    const observed = await read(await f.request("observed"));
    expect(observed).toMatchObject({
      tenantId: "tenant-a",
      workspaceId: "workspace-a",
      state: "verified",
      payload: { workspace: { name: "After" } },
      configuration: { versionId: "cfg-1" },
    });
    expect(observed.revision).not.toBe(before.revision);
    f.raw.exec("UPDATE workspaces SET name='External change' WHERE id='workspace-a'");
    const drift = await read(await f.request("observed"));
    expect(drift.state).toBe("drifted");
    expect(drift.payloadHash).not.toBe(drift.configuration.payloadHash);
  });

  it("allows an exact retry but refuses old versions after a newer apply", async () => {
    const f = fixture();
    const { body } = await f.apply("One");
    expect((await f.request("apply", body)).status).toBe(200);
    expect((await f.apply("Two", 2)).response.status).toBe(200);
    expect((await f.request("apply", body)).status).toBe(409);
    expect((await f.apply("Rollback to one", 3)).response.status).toBe(200);
  });

  it("refuses stale impact revisions and the loser of competing applies", async () => {
    const f = fixture();
    const before = await read(await f.request("observed"));
    expect((await f.apply("One", 1, before.revision)).response.status).toBe(200);
    expect((await f.apply("Two", 2, before.revision)).response.status).toBe(409);
  });

  it.each(["member", "guest"])("refuses %s writes while permitting scoped reads", async (role) => {
    const f = fixture();
    f.raw.prepare("UPDATE tenant_users SET role=?").run(role);
    expect((await f.request("observed")).status).toBe(200);
    expect((await f.apply("Blocked")).response.status).toBe(403);
  });

  it("uses case-insensitive membership roles at both authorization and CAS", async () => {
    const f = fixture();
    f.raw.exec("UPDATE tenant_users SET role='Admin', status='Active'");
    expect((await f.apply("Allowed")).response.status).toBe(200);
  });

  it("bounds the request before parsing", async () => {
    const f = fixture();
    expect((await f.request("apply", { oversized: "x".repeat(16_384) })).status).toBe(413);
  });

  it("rejects revoked membership and cross-tenant workspaces", async () => {
    const f = fixture();
    expect(
      (
        await f.request("observed", undefined, {
          path: base.replace("workspace-a", "workspace-b") + "/observed",
        })
      ).status
    ).toBe(404);
    expect(
      (
        await f.request("observed", undefined, {
          path: base.replace("tenant-a", "tenant-b") + "/observed",
        })
      ).status
    ).toBe(403);
    f.raw.exec("UPDATE tenant_users SET status='revoked'");
    expect((await f.request("observed")).status).toBe(403);
  });

  it("rejects header-only identity and unbound assertions", async () => {
    const f = fixture();
    expect((await f.request("observed", undefined, { noAuth: true })).status).not.toBe(200);
    expect(
      (await f.request("observed", undefined, { assertionPath: "/another/path" })).status
    ).toBe(401);
    expect((await f.request("apply", {}, { assertionBody: "different" })).status).toBe(401);
  });

  it("rejects unsupported sections, hash changes, identity fields and malformed settings", async () => {
    const f = fixture();
    const { body } = await f.apply("One");
    expect(
      (
        await f.request("apply", {
          ...body,
          payload: { workspace: { name: "One" }, connections: [] },
        })
      ).status
    ).toBe(400);
    expect(
      (await f.request("apply", { ...body, payload: { workspace: { name: "Changed" } } })).status
    ).toBe(409);
    expect((await f.request("apply", { ...body, tenantId: "tenant-b" })).status).toBe(400);
    f.raw.exec("UPDATE workspaces SET settings='invalid' WHERE id='workspace-a'");
    expect((await f.request("observed")).status).toBe(503);
  });
});
