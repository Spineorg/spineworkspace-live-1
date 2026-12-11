// packages/spine-schema/src/mapping-activation-lifecycle.test.ts
//
// G-18 (FEAT-002): End-to-end MappingActivationStore lifecycle tests.
//
// The granular activation invariants are covered in mapping-plane.test.ts.
// This file proves the full lifecycle as a single ordered sequence, which is
// the contract the pipeline write path relies on:
//
//   register -> activate -> resolve(returns it)
//            -> retire(version, reason, by, at) -> resolve(undefined / stale)
//            -> resolve({connectionRevoked:true}) -> undefined (stale degradation)
//
// plus the one-active-version-per-key invariant (activating a *different*
// active version for the same key throws).

import { describe, expect, it } from "vitest";

import { MappingActivationStore, hashMappingVersion } from "./mapping-plane.js";
import type { MappingVersion } from "./mapping.js";

const NOW = "2026-09-11T10:00:00.000Z";

/** Factory mirroring the style of mapping-plane.test.ts. */
function makeMappingVersion(overrides: Partial<MappingVersion> = {}): MappingVersion {
  const base: MappingVersion = {
    id: "mpv_lifecycle_1",
    tenant_id: "tnt_lifecycle",
    provider: "salesforce",
    provider_object_class: "BUSINESS_ENTITY",
    provider_object_name: "Account",
    version: 1,
    hash: "",
    canonical_object: "Organization",
    canonical_object_table: "spine.entities",
    source_precedence: "tenant_authoritative",
    conflict_policy: "tenant_authoritative",
    write_mode: "governed_canonical",
    sync_direction: "inbound_only",
    field_mappings: [
      {
        provider_field: "Name",
        canonical_field: "Organization.name",
        transformation: { kind: "passthrough" },
        required: true,
        authoritative: true,
        confidence: 1,
      },
    ],
    identity: { provider_keys: ["Id"], namespace: "salesforce.Account.Id" },
    relationships: [],
    sample_test_required: true,
    sample_test_passed: true,
    status: "draft",
    created_at: NOW,
    updated_at: NOW,
    ...overrides,
  };
  base.hash = hashMappingVersion(base);
  return base;
}

describe("G-18: MappingActivationStore full lifecycle", () => {
  it("register -> activate -> resolve -> retire -> resolve-undefined -> connectionRevoked-undefined", () => {
    const store = new MappingActivationStore();

    // register a draft version, then activate it
    const version = makeMappingVersion({
      status: "active",
      activated_at: NOW,
      activated_by: "user-1",
    });
    store.activate(version);

    // resolve returns the active version
    const active = store.resolve("tnt_lifecycle", "salesforce", "BUSINESS_ENTITY", "Account");
    expect(active).toBeDefined();
    expect(active?.mapping_version.id).toBe("mpv_lifecycle_1");
    expect(active?.mapping_version.status).toBe("active");

    // while active, a revoked connection degrades to undefined (stale, not empty
    // silently — the caller records stale resolutions downstream)
    const revokedWhileActive = store.resolve(
      "tnt_lifecycle",
      "salesforce",
      "BUSINESS_ENTITY",
      "Account",
      { connectionRevoked: true }
    );
    expect(revokedWhileActive).toBeUndefined();

    // retire the active version — the active slot is cleared
    store.retire(version, "superseded by v2", "user-1", NOW);
    expect(version.status).toBe("retired");
    expect(version.retired_by).toBe("user-1");
    expect(version.retirement_reason).toBe("superseded by v2");
    expect(version.retired_at).toBe(NOW);

    // resolve now returns undefined (no active version for the key)
    const afterRetire = store.resolve("tnt_lifecycle", "salesforce", "BUSINESS_ENTITY", "Account");
    expect(afterRetire).toBeUndefined();

    // resolving a retired key with connectionRevoked is also undefined
    const revokedAfterRetire = store.resolve(
      "tnt_lifecycle",
      "salesforce",
      "BUSINESS_ENTITY",
      "Account",
      { connectionRevoked: true }
    );
    expect(revokedAfterRetire).toBeUndefined();
  });

  it("enforces one-active-version-per-key (activating a different active version throws)", () => {
    const store = new MappingActivationStore();
    const v1 = makeMappingVersion({ id: "mpv_v1", version: 1, status: "active" });
    const v2 = makeMappingVersion({ id: "mpv_v2", version: 2, status: "active" });

    store.activate(v1);
    expect(() => store.activate(v2)).toThrow(/Refusing to overwrite/);

    // the original active version is untouched
    const active = store.resolve("tnt_lifecycle", "salesforce", "BUSINESS_ENTITY", "Account");
    expect(active?.mapping_version.id).toBe("mpv_v1");
  });

  it("allows re-activation of a new version after the prior one is retired, recording the retired id", () => {
    const store = new MappingActivationStore();
    const v1 = makeMappingVersion({ id: "mpv_v1", version: 1, status: "active" });
    const v2 = makeMappingVersion({ id: "mpv_v2", version: 2, status: "active" });

    store.activate(v1);
    store.retire(v1, "replaced", "user-1", NOW);
    store.activate(v2);

    const active = store.resolve("tnt_lifecycle", "salesforce", "BUSINESS_ENTITY", "Account");
    expect(active?.mapping_version.id).toBe("mpv_v2");
    expect(active?.retired_version_ids).toContain("mpv_v1");
  });

  it("keeps activation keys isolated per provider_object_class (BUSINESS_ENTITY vs IDENTITY)", () => {
    const store = new MappingActivationStore();
    const businessEntity = makeMappingVersion({ id: "mpv_be", status: "active" });
    const identity = makeMappingVersion({
      id: "mpv_id",
      provider_object_class: "IDENTITY",
      provider_object_name: "Contact",
      status: "active",
    });

    store.activate(businessEntity);
    store.activate(identity);

    expect(
      store.resolve("tnt_lifecycle", "salesforce", "BUSINESS_ENTITY", "Account")?.mapping_version.id
    ).toBe("mpv_be");
    expect(
      store.resolve("tnt_lifecycle", "salesforce", "IDENTITY", "Contact")?.mapping_version.id
    ).toBe("mpv_id");
    // A class mismatch does not resolve the other class's activation
    expect(store.resolve("tnt_lifecycle", "salesforce", "IDENTITY", "Account")).toBeUndefined();
  });
});
