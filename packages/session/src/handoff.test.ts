import { describe, expect, it } from "vitest";

import {
  createHandoff,
  HandoffError,
  memoryHandoffStore,
  redeemHandoff,
  type HandoffRevalidator,
} from "./handoff";

const AUD = "https://cs.spineworkspace.com";
const NOW = 1_800_000_000;
const BINDING = "a".repeat(64);
const OTHER_BINDING = "b".repeat(64);
const base = {
  actorId: "u1",
  tenantId: "t1",
  workspaceId: "w1",
  audience: AUD,
  credentialBinding: BINDING,
  now: NOW,
  credentialExpiresAt: NOW + 600,
};

/** A trusted authority that affirms the actor, membership and entitlement. */
const okAuthority: HandoffRevalidator = async () => ({ ok: true });

function issued(over: Partial<typeof base> = {}) {
  const record = createHandoff({ ...base, ...over });
  const store = memoryHandoffStore();
  return { record, store };
}

function redeemInput(id: string, over: Partial<Parameters<typeof redeemHandoff>[1]> = {}) {
  return {
    id,
    audience: AUD,
    credentialBinding: BINDING,
    tenantId: "t1",
    now: NOW + 1,
    revalidate: okAuthority,
    ...over,
  };
}

describe("cross-application handoff", () => {
  it("mints an opaque reference that is worthless as a credential", () => {
    const { record } = issued();
    expect(record.id).toMatch(/^[0-9a-f]{64}$/);
    expect(record).toMatchObject({ audience: AUD, tenantId: "t1", subject: "human" });
    expect(record.expiresAt).toBe(NOW + 60);
    // The binding is a digest, never the credential itself.
    expect(record.credentialBinding).toBe(BINDING);
  });

  it("caps lifetime at 60s and never beyond the credential", () => {
    expect(issued().record.expiresAt).toBe(NOW + 60);
    expect(issued({ credentialExpiresAt: NOW + 20 }).record.expiresAt).toBe(NOW + 20);
  });

  it("refuses a non-estate or non-https audience, and a non-human subject", () => {
    for (const audience of [
      "https://evil.test",
      "http://cs.spineworkspace.com",
      "https://cs.spineworkspace.com.evil.test",
      "https://cs.spi....com@evil.test",
    ]) {
      expect(() => createHandoff({ ...base, audience })).toThrow(HandoffError);
    }
    expect(() => createHandoff({ ...base, subject: "host" })).toThrow(/non-human/);
  });

  it("refuses to issue on an already expired credential, or without a usable binding", () => {
    expect(() => createHandoff({ ...base, credentialExpiresAt: NOW - 1 })).toThrow(
      /credential-expired/
    );
    expect(() => createHandoff({ ...base, credentialBinding: "" })).toThrow(/invalid/);
    expect(() => createHandoff({ ...base, credentialBinding: "not-a-digest" })).toThrow(/invalid/);
  });

  it("redeems once, for the right audience", async () => {
    const { record, store } = issued();
    await store.issue(record);
    const redeemed = await redeemHandoff(store, redeemInput(record.id, { now: NOW + 5 }));
    expect(redeemed.actorId).toBe("u1");
    expect(store.size()).toBe(0);
  });

  it("rejects replay and concurrent redemption", async () => {
    const { record, store } = issued();
    await store.issue(record);
    const results = await Promise.allSettled([
      redeemHandoff(store, redeemInput(record.id)),
      redeemHandoff(store, redeemInput(record.id)),
    ]);
    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    expect(results.filter((r) => r.status === "rejected")).toHaveLength(1);
    await expect(redeemHandoff(store, redeemInput(record.id, { now: NOW + 2 }))).rejects.toThrow(
      /not-found/
    );
  });

  it("refuses the wrong destination even with a valid reference", async () => {
    const { record, store } = issued();
    await store.issue(record);
    await expect(
      redeemHandoff(store, redeemInput(record.id, { audience: "https://ai.spineworkspace.com" }))
    ).rejects.toThrow(/wrong-audience/);
  });

  it("refuses an expired handoff", async () => {
    const { record, store } = issued();
    await store.issue(record);
    await expect(redeemHandoff(store, redeemInput(record.id, { now: NOW + 61 }))).rejects.toThrow(
      /not-found/
    );
  });

  it("refuses when the credential expired before the handoff was redeemed", async () => {
    const { record, store } = issued({ credentialExpiresAt: NOW + 30 });
    await store.issue(record);
    await expect(redeemHandoff(store, redeemInput(record.id, { now: NOW + 31 }))).rejects.toThrow(
      /not-found|expired|credential-expired/
    );
  });

  it("refuses an unknown reference", async () => {
    const store = memoryHandoffStore();
    await expect(redeemHandoff(store, redeemInput("a".repeat(64), { now: NOW }))).rejects.toThrow(
      /not-found/
    );
  });

  it("binds tenant and workspace to the record, not to the caller", async () => {
    const { record, store } = issued({ tenantId: "t_acme" });
    await store.issue(record);
    const redeemed = await redeemHandoff(store, redeemInput(record.id, { tenantId: "t_acme" }));
    expect(redeemed.tenantId).toBe("t_acme");
    expect(redeemed.workspaceId).toBe("w1");
  });

  it("refuses a credential that is not the one the reference was minted under", async () => {
    const { record, store } = issued();
    await store.issue(record);
    await expect(
      redeemHandoff(store, redeemInput(record.id, { credentialBinding: OTHER_BINDING }))
    ).rejects.toThrow(/credential-binding-mismatch/);
    // A mismatch consumes the reference: the attempt is not a probe.
    expect(store.size()).toBe(0);
    await expect(redeemHandoff(store, redeemInput(record.id))).rejects.toThrow(/not-found/);
  });

  it("refuses a cross-tenant redemption", async () => {
    const { record, store } = issued();
    await store.issue(record);
    await expect(
      redeemHandoff(store, redeemInput(record.id, { tenantId: "t_other" }))
    ).rejects.toThrow(/wrong-tenant/);
  });

  it("rejects membership and entitlement that the authority no longer affirms", async () => {
    const cases = ["revoked-membership", "missing-entitlement", "credential-invalid"] as const;
    for (const reason of cases) {
      const { record, store } = issued();
      await store.issue(record);
      await expect(
        redeemHandoff(
          store,
          redeemInput(record.id, { revalidate: async () => ({ ok: false, reason }) })
        )
      ).rejects.toThrow(new RegExp(reason));
    }
  });

  it("fails closed when the authority cannot answer, and burns the reference", async () => {
    const { record, store } = issued();
    await store.issue(record);
    await expect(
      redeemHandoff(
        store,
        redeemInput(record.id, {
          revalidate: async () => {
            throw new Error("gateway_unreachable");
          },
        })
      )
    ).rejects.toThrow(/unavailable/);
    expect(store.size()).toBe(0);
    await expect(redeemHandoff(store, redeemInput(record.id, { now: NOW + 2 }))).rejects.toThrow(
      /not-found/
    );
  });

  it("refuses an authority answer that is not an affirmation", async () => {
    const { record, store } = issued();
    await store.issue(record);
    await expect(
      redeemHandoff(
        store,
        redeemInput(record.id, { revalidate: async () => ({ ok: false }) })
      )
    ).rejects.toThrow(/unavailable/);
  });
});
