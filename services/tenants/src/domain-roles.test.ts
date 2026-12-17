import { DatabaseSync, type SQLInputValue } from "node:sqlite";
import { readFileSync } from "node:fs";
import { URL as NodeURL } from "node:url";
import { afterEach, beforeEach, expect, it } from "vitest";
import { digestContextRequestBody } from "@spineworkspace/context-contracts";
import {
  parseDomainRoles,
  type DomainRoleCommand,
  type DomainRoleScope,
} from "@spineworkspace/contracts";
import { effectiveDomainAccess, membershipDomainGrant } from "@spineworkspace/workbench-config";
import { assertionFor, TEST_ASSERTION_SECRET } from "./test-harness";
import { handleDomainRoles } from "./domain-roles";

const scope = { tenantId: "tenant-a", workspaceId: "workspace-a", principalId: "actor-a" };
let raw: DatabaseSync,
  db: D1Database,
  beforeBatch: (() => void) | undefined,
  loseAck: boolean,
  failListing: boolean;
beforeEach(() => {
  raw = new DatabaseSync(":memory:");
  beforeBatch = undefined;
  loseAck = false;
  failListing = false;
  for (const name of ["0001_init_tenants", "0013_membership_audit"])
    raw.exec(readFileSync(new NodeURL(`../migrations/${name}.sql`, import.meta.url), "utf8"));
  raw.exec(`ALTER TABLE tenant_users ADD COLUMN principal_id TEXT;
    INSERT INTO tenants(id,name,slug) VALUES('tenant-a','A','a'),('tenant-b','B','b');
    INSERT INTO workspaces(id,tenant_id,name) VALUES('workspace-a','tenant-a','A'),('workspace-b','tenant-b','B');
    INSERT INTO tenant_users(id,tenant_id,principal_id,name,email,role,metadata) VALUES
      ('member-a','tenant-a','actor-a','Administrator','admin@example.test','owner','{}'),
      ('member-b','tenant-a','actor-b','Member','member@example.test','member','{"work_profile":{"role":"sales-rep"},"allowed_domains":["sales","personal"],"preference":"retain"}'),
      ('member-c','tenant-b','actor-c','Other','other@example.test','member','{}');`);
  let tail = Promise.resolve();
  db = {
    prepare(sql: string) {
      const statement = (args: SQLInputValue[]) => ({
        bind: (...values: SQLInputValue[]) => statement(values),
        async first() {
          return raw.prepare(sql).get(...args) ?? null;
        },
        async all() {
          return failListing && sql.includes("ORDER BY id LIMIT 101")
            ? { success: false }
            : { success: true, results: raw.prepare(sql).all(...args) };
        },
        async run() {
          return {
            success: true,
            meta: { changes: Number(raw.prepare(sql).run(...args).changes) },
          };
        },
      });
      return statement([]);
    },
    async batch(statements: { run(): Promise<unknown> }[]) {
      const result = tail.then(async () => {
        beforeBatch?.();
        raw.exec("BEGIN");
        try {
          const rows = [];
          for (const statement of statements) rows.push(await statement.run());
          raw.exec("COMMIT");
          if (loseAck) {
            loseAck = false;
            throw new Error("fixture_ack_lost");
          }
          return rows;
        } catch (error) {
          if (raw.isTransaction) raw.exec("ROLLBACK");
          throw error;
        }
      });
      tail = result.then(
        () => undefined,
        () => undefined
      );
      return result;
    },
  } as unknown as D1Database;
});
afterEach(() => raw.close());
async function request(target = "", command?: unknown, actor: DomainRoleScope = scope) {
  const path = `/internal/domain-roles${target ? `/${target}` : ""}`,
    body = command === undefined ? "" : JSON.stringify(command),
    method = command === undefined ? "GET" : "PUT";
  const assertion = await assertionFor(actor.tenantId, actor.principalId, {
    method,
    path,
    workspaceId: actor.workspaceId,
    bodyDigest: await digestContextRequestBody(body),
  });
  return handleDomainRoles(
    new Request(`https://tenants${path}`, {
      method,
      headers: { "content-type": "application/json", "x-iw-gateway-assertion": assertion },
      body: body || undefined,
    }),
    { DB: db, CONTEXT_GATEWAY_ASSERTION_SECRET: TEST_ASSERTION_SECRET }
  );
}
async function command(
  role: DomainRoleCommand["role"] = "viewer",
  domainId = "sales"
): Promise<DomainRoleCommand> {
  const evidence = parseDomainRoles(await (await request("member-b")).json(), scope, "member-b");
  if (!evidence) throw new Error("fixture_evidence_invalid");
  return {
    expectedRevision: evidence.target.revision,
    domainId,
    role,
    requestKey: crypto.randomUUID(),
  };
}
function metadata() {
  const row = raw.prepare("SELECT metadata FROM tenant_users WHERE id='member-b'").get() as {
    metadata: string;
  };
  return JSON.parse(row.metadata) as Record<string, unknown>;
}
it("projects current own roles, limits nonadministrators to themselves and never lists another tenant", async () => {
  const response = await request();
  expect(response.status).toBe(200);
  const evidence = parseDomainRoles(await response.json(), scope);
  expect(evidence?.members.map((member) => member.id)).toEqual(["member-a", "member-b"]);
  expect((await request("member-c")).status).toBe(404);
  const member = { ...scope, principalId: "actor-b" };
  expect((await request("member-a", undefined, member)).status).toBe(403);
  const own = parseDomainRoles(await (await request("", undefined, member)).json(), member);
  expect(own?.canManage).toBe(false);
  expect(own?.members).toHaveLength(1);
});
it("durably grants, downgrades and revokes with independent readback and retained metadata", async () => {
  for (const role of ["contributor", "viewer", "revoked"] as const) {
    const input = await command(role),
      response = await request("member-b", input);
    expect(response.status).toBe(200);
    const ack = (await response.json()) as { decisionId: string };
    const read = parseDomainRoles(await (await request("member-b")).json(), scope, "member-b");
    expect(read?.domains.find((domain) => domain.id === "sales")).toMatchObject({
      role,
      decisionId: ack.decisionId,
      source: "explicit",
    });
    expect(effectiveDomainAccess("member", metadata(), "sales")).toBe(role);
    expect(membershipDomainGrant("member", metadata()).departments.includes("sales")).toBe(
      role !== "revoked"
    );
  }
  expect(metadata().preference).toBe("retain");
  expect(
    raw.prepare("SELECT count(*) n FROM membership_audit WHERE action='domain_role.changed'").get()
  ).toEqual({ n: 3 });
  expect(raw.prepare("SELECT role FROM tenant_users WHERE id='member-b'").get()).toEqual({
    role: "member",
  });
});
it("does not grant organization roles, internal/alias domains, approval or execution authority", async () => {
  for (const patch of [
    { role: "owner" },
    { domainId: "brandstore" },
    { domainId: "engineering" },
    { domainId: "personal" },
    { role: "contributor", permissions: ["proposal:approve"] },
  ]) {
    expect((await request("member-b", { ...(await command()), ...patch })).status).toBe(400);
  }
  expect((await request("member-b", await command("contributor"))).status).toBe(200);
  expect(membershipDomainGrant("member", metadata()).permissions).not.toContain("proposal:approve");
});
it("rejects member self-escalation and administrator edits of owner authority", async () => {
  expect(
    (await request("member-b", await command(), { ...scope, principalId: "actor-b" })).status
  ).toBe(403);
  raw.exec(
    "UPDATE tenant_users SET role='admin' WHERE id='member-a'; UPDATE tenant_users SET role='owner' WHERE id='member-b'"
  );
  expect((await request("member-b", await command())).status).toBe(403);
});
it("requires administrator domain authority before widening another member", async () => {
  const own = parseDomainRoles(await (await request()).json(), scope)!;
  expect(
    (
      await request("member-a", {
        requestKey: crypto.randomUUID(),
        expectedRevision: own.target.revision,
        domainId: "sales",
        role: "viewer",
      })
    ).status
  ).toBe(200);
  expect((await request("member-b", await command("contributor"))).status).toBe(403);
});
it.each(["administrator", "target", "tenant", "workspace", "metadata"])(
  "fences a concurrent %s change at the actual SQL write",
  async (change) => {
    const input = await command("revoked");
    beforeBatch = () => {
      beforeBatch = undefined;
      if (change === "administrator")
        raw.exec("UPDATE tenant_users SET role='member' WHERE id='member-a'");
      if (change === "target")
        raw.exec("UPDATE tenant_users SET status='revoked' WHERE id='member-b'");
      if (change === "tenant") raw.exec("UPDATE tenants SET status='inactive' WHERE id='tenant-a'");
      if (change === "workspace") raw.exec("DELETE FROM workspaces WHERE id='workspace-a'");
      if (change === "metadata")
        raw.exec(
          "UPDATE tenant_users SET metadata=json_set(metadata,'$.preference','new') WHERE id='member-b'"
        );
    };
    expect([403, 409]).toContain((await request("member-b", input)).status);
    expect(metadata().domain_roles).toBeUndefined();
    expect(raw.prepare("SELECT count(*) n FROM membership_audit").get()).toEqual({ n: 0 });
  }
);
it("rolls back the policy when audit insertion fails", async () => {
  raw.exec(
    "CREATE TRIGGER deny_audit BEFORE INSERT ON membership_audit BEGIN SELECT RAISE(ABORT,'fixture_audit_failure'); END"
  );
  expect((await request("member-b", await command())).status).toBe(503);
  expect(metadata().domain_roles).toBeUndefined();
});
it("retries a lost acknowledgement without duplicating a grant or audit; changed requests cannot reuse a key", async () => {
  const input = await command();
  loseAck = true;
  expect((await request("member-b", input)).status).toBe(503);
  expect((await request("member-b", input)).status).toBe(200);
  expect((await request("member-b", { ...input, role: "contributor" })).status).toBe(409);
  expect(raw.prepare("SELECT count(*) n FROM membership_audit").get()).toEqual({ n: 1 });
});
it("only one conflicting review can commit; an old retry cannot overwrite its replacement", async () => {
  const first = await command(),
    second = { ...first, requestKey: crypto.randomUUID(), role: "revoked" as const };
  const responses = await Promise.all([request("member-b", first), request("member-b", second)]);
  expect(responses.map((response) => response.status).sort()).toEqual([200, 409]);
  expect((await request("member-b", await command("revoked"))).status).toBe(200);
  expect((await request("member-b", first)).status).toBe(409);
  expect(effectiveDomainAccess("member", metadata(), "sales")).toBe("revoked");
});
it("rejects foreign workspace assertions and missing private authority", async () => {
  expect((await request("", undefined, { ...scope, workspaceId: "workspace-b" })).status).toBe(403);
  const response = await handleDomainRoles(
    new Request("https://tenants/internal/domain-roles", {
      headers: { "x-tenant-id": "tenant-a", "x-user-id": "actor-a", "x-role": "owner" },
    }),
    { DB: db }
  );
  expect(response.status).toBe(401);
});

it("does not label a failed member-list read as a successful empty organization", async () => {
  failListing = true;
  const response = await request();
  expect(response.status).toBe(503);
  expect(await response.json()).toEqual({ error: "domain_roles_unavailable" });
});

it.each(["member%2Fother", "mem%253Atenant%253Aprincipal", "member%3Fquery", "member%23fragment", "member%5Cother", "member%00", "member%", "member%3G", "x".repeat(241)])(
  "rejects unsafe owner membership segment %j", async (id) => {
    expect((await request(id)).status).toBe(404);
    expect(raw.prepare("SELECT count(*) n FROM membership_audit").get()).toEqual({ n: 0 });
  }
);
