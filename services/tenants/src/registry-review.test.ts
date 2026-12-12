import { afterEach, describe, expect, it } from "vitest";
import { registryOwnerFixture } from "./registry-review.fixtures";
const fixtures: ReturnType<typeof registryOwnerFixture>[] = [];
const fixture = () => {
  const f = registryOwnerFixture();
  fixtures.push(f);
  return f;
};
afterEach(() => fixtures.splice(0).forEach((f) => f.raw.close()));
const input = () => ({
  command: {
    requestKey: crypto.randomUUID(),
    snapshotHash: "a".repeat(64),
    verdict: "reviewed",
    reason: "Verified exact owner records",
  },
  evidence: {
    snapshotHash: "a".repeat(64),
    compiledHash: "b".repeat(64),
    runtimeHash: "c".repeat(64),
    validationHash: "d".repeat(64),
    observedAt: new Date().toISOString(),
    environment: "test",
    attentionCount: 0,
  },
});
describe("Registry review durable operator authority", () => {
  it("persists one immutable review and independently reads exact actor/workspace receipt", async () => {
    const f = fixture(),
      value = input();
    const response = await f.request(value);
    expect(response.status).toBe(200);
    const ack = (await response.json()) as { reviewId: string };
    const read = await f.request(undefined, `/${value.command.requestKey}`);
    expect(read.status).toBe(200);
    expect(await read.json()).toMatchObject({
      records: [
        {
          id: ack.reviewId,
          actorId: "operator",
          snapshotHash: value.command.snapshotHash,
          evidence: value.evidence,
        },
      ],
    });
    expect(() => f.raw.exec("UPDATE platform_registry_reviews SET reason='changed'")).toThrow(
      "immutable_registry_review"
    );
    expect(() => f.raw.exec("DELETE FROM platform_registry_reviews")).toThrow(
      "immutable_registry_review"
    );
  });
  it("replays after lost response without a second record, rejects changed decision", async () => {
    const f = fixture(),
      value = input();
    const first = await (await f.request(value)).json();
    expect(
      await (
        await f.request({
          ...value,
          evidence: { ...value.evidence, observedAt: new Date().toISOString() },
        })
      ).json()
    ).toEqual(first);
    expect(
      (await f.request({ ...value, command: { ...value.command, reason: "Different note" } }))
        .status
    ).toBe(409);
    expect(f.raw.prepare("SELECT count(*) AS n FROM platform_registry_reviews").get()?.n).toBe(1);
  });
  it.each(["none", "body", "path"])("rejects %s request assertion before effect", async (mode) => {
    const f = fixture();
    expect(
      (
        await f.request(
          input(),
          "",
          mode === "none"
            ? { noAuth: true }
            : mode === "body"
              ? { assertedBody: "{}" }
              : { assertedPath: "/internal/other" }
        )
      ).status
    ).toBe(401);
    expect(f.raw.prepare("SELECT count(*) AS n FROM platform_registry_reviews").get()?.n).toBe(0);
  });
  it.each([
    "UPDATE platform_operators SET status='revoked'",
    "UPDATE platform_operators SET expires_at='2000-01-01T00:00:00Z'",
    "UPDATE tenant_users SET status='revoked'",
    "UPDATE tenants SET status='suspended'",
  ])("current authority fails closed: %s", async (sql) => {
    const f = fixture();
    f.raw.exec(sql);
    expect((await f.request(input())).status).toBe(403);
    expect((await f.request()).status).toBe(403);
  });
  it("observer can inspect history but cannot review", async () => {
    const f = fixture();
    f.raw.exec("UPDATE platform_operators SET role='observer'");
    expect((await f.request()).status).toBe(200);
    expect((await f.request(input())).status).toBe(403);
  });
  it("revocation between verification and atomic insert wins without an audit row", async () => {
    const f = fixture();
    f.setBeforeInsert(() => f.raw.exec("UPDATE platform_operators SET status='revoked'"));
    expect((await f.request(input())).status).toBe(403);
    expect(f.raw.prepare("SELECT count(*) AS n FROM platform_registry_reviews").get()?.n).toBe(0);
  });
  it("same key in another workspace cannot read earlier receipt and revoked replay is denied", async () => {
    const f = fixture(),
      value = input();
    expect((await f.request(value)).status).toBe(200);
    expect(
      (await f.request(undefined, `/${value.command.requestKey}`, { workspace: "other-ws" })).status
    ).toBe(404);
    f.raw.exec("UPDATE platform_operators SET status='revoked'");
    expect((await f.request(value)).status).toBe(403);
  });
  it("rejects mismatched/old evidence and reports read failures without invented acknowledgement", async () => {
    const f = fixture(),
      value = input();
    expect(
      (await f.request({ ...value, evidence: { ...value.evidence, snapshotHash: "e".repeat(64) } }))
        .status
    ).toBe(400);
    expect(
      (
        await f.request({
          ...value,
          evidence: { ...value.evidence, observedAt: "2000-01-01T00:00:00Z" },
        })
      ).status
    ).toBe(409);
    f.setFailRead(true);
    expect((await f.request(value)).status).toBe(503);
    expect((await f.request()).status).toBe(503);
  });
});
