import { describe, expect, it } from "vitest";

import { isRecordLinkedToAnchor, linkCanHint, linkCanSupplyContext } from "./entity-link.js";

describe("link verification semantics", () => {
  it("only verified links supply decisive context", () => {
    expect(linkCanSupplyContext({ verificationStatus: "verified" })).toBe(true);
    expect(linkCanSupplyContext({ verificationStatus: "inferred" })).toBe(false);
    expect(linkCanSupplyContext({ verificationStatus: "pending" })).toBe(false);
    expect(linkCanSupplyContext({ verificationStatus: "invalidated" })).toBe(false);
  });

  it("verified and inferred links may hint; pending and invalidated may not", () => {
    expect(linkCanHint({ verificationStatus: "verified" })).toBe(true);
    expect(linkCanHint({ verificationStatus: "inferred" })).toBe(true);
    expect(linkCanHint({ verificationStatus: "pending" })).toBe(false);
    expect(linkCanHint({ verificationStatus: "invalidated" })).toBe(false);
  });
});

describe("isRecordLinkedToAnchor", () => {
  const anchors = new Set(["acct_a", "acme corp"]);
  const noLinks = new Set<string>();

  it("links via the tenant-scoped link hint set", () => {
    expect(isRecordLinkedToAnchor({ id: "t1" }, anchors, new Set(["t1"]))).toBe(true);
  });

  it("links via payload account_id", () => {
    expect(
      isRecordLinkedToAnchor({ id: "t1", data: { account_id: "acct_a" } }, anchors, noLinks)
    ).toBe(true);
  });

  it("links via account name reference", () => {
    expect(
      isRecordLinkedToAnchor({ id: "t1", data: { account: "Acme Corp" } }, anchors, noLinks)
    ).toBe(true);
  });

  it("does not associate a record with a different account's id", () => {
    expect(
      isRecordLinkedToAnchor({ id: "t1", data: { account_id: "acct_b" } }, anchors, noLinks)
    ).toBe(false);
  });

  it("does not associate a record with no account reference — type alone is not linkage", () => {
    expect(isRecordLinkedToAnchor({ id: "t1", type: "ticket" }, anchors, noLinks)).toBe(false);
  });

  it("does not associate on a stale link absent from the hint set", () => {
    // A link row for another tenant never lands in the tenant-scoped hint set.
    expect(isRecordLinkedToAnchor({ id: "t1" }, anchors, new Set(["other"]))).toBe(false);
  });
});
