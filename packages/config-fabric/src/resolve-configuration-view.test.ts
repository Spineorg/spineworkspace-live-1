import { join } from "node:path";

import { describe, expect, it } from "vitest";

import { FabricValidationError } from "./errors.ts";
import { loadConfigurationViewFiles, validateConfigurationViews } from "./load-configuration-views.ts";
import {
  ConfigurationViewResolutionError,
  resolveConfigurationView,
} from "./resolve-configuration-view.ts";

type RawView = {
  file: string;
  relativePath: string;
  raw: unknown;
};

function view(
  id: string,
  spec: Record<string, unknown>,
  extra: Record<string, unknown> = {}
): RawView {
  return {
    file: `/tmp/${id}.yaml`,
    relativePath: `config/fabric/views/${id}.yaml`,
    raw: {
      apiVersion: "spineworkspace.io/v1",
      kind: "ConfigurationView",
      metadata: { id, version: "1.0.0" },
      ...extra,
      spec,
    },
  };
}

function load(...entries: RawView[]) {
  return validateConfigurationViews(entries);
}

describe("resolveConfigurationView", () => {
  it("resolves the base view when no scope is given", () => {
    const views = load(
      view("view.base", { scope: { level: "base" }, features: { entity_360: true } })
    );

    const resolved = resolveConfigurationView({ views, scope: {} });

    expect(resolved.view).toEqual({ features: { entity_360: true } });
    expect(resolved.contributingViews.map((v) => v.id)).toEqual(["view.base"]);
    expect(resolved.resolvedViewSha).toMatch(/^[a-f0-9]{64}$/);
  });

  it("lets an organization view override base and merge nested objects", () => {
    const views = load(
      view("view.base", {
        scope: { level: "base" },
        infrastructure: { relational: { adapter: "neon" } },
        features: { entity_360: true, renewal_risk: false },
      }),
      view("org.acme", {
        scope: { level: "organization", organizationId: "org_acme" },
        infrastructure: { relational: { connection: { secretRef: "ACME_DATABASE_URL" } } },
        features: { renewal_risk: true },
      })
    );

    const resolved = resolveConfigurationView({ views, scope: { organizationId: "org_acme" } });

    expect(resolved.view.infrastructure).toEqual({
      relational: { adapter: "neon", connection: { secretRef: "ACME_DATABASE_URL" } },
    });
    expect(resolved.view.features).toEqual({ entity_360: true, renewal_risk: true });
    expect(resolved.contributingViews.map((v) => v.id)).toEqual(["view.base", "org.acme"]);
  });

  it("lets a user view override its organization view", () => {
    const views = load(
      view("view.base", { scope: { level: "base" }, development: { logLevel: "info" } }),
      view("org.acme", {
        scope: { level: "organization", organizationId: "org_acme" },
        development: { logLevel: "warn" },
      }),
      view("user.analyst", {
        scope: { level: "user", organizationId: "org_acme", userId: "usr_analyst" },
        development: { logLevel: "debug" },
      })
    );

    const resolved = resolveConfigurationView({
      views,
      scope: { organizationId: "org_acme", userId: "usr_analyst" },
    });

    expect(resolved.view.development).toEqual({ logLevel: "debug" });
    expect(resolved.contributingViews.map((v) => v.id)).toEqual([
      "view.base",
      "org.acme",
      "user.analyst",
    ]);
  });

  it("does not apply a user view belonging to another organization", () => {
    const views = load(
      view("view.base", { scope: { level: "base" }, features: { a: true } }),
      view("org.other", { scope: { level: "organization", organizationId: "org_other" } }),
      view("user.other", {
        scope: { level: "user", organizationId: "org_other", userId: "usr_analyst" },
        preferences: { density: "compact" },
      })
    );

    const resolved = resolveConfigurationView({
      views,
      scope: { organizationId: "org_acme", userId: "usr_analyst" },
    });

    expect(resolved.view.features).toEqual({ a: true });
    expect(resolved.contributingViews.map((v) => v.id)).toEqual(["view.base"]);
  });

  it("applies an extends chain parent-first", () => {
    const views = load(
      view("view.a", { scope: { level: "base" }, features: { a: true } }),
      view("view.b", { scope: { level: "base" }, features: { b: true } }, { extends: ["view.a"] })
    );

    const resolved = resolveConfigurationView({ views, scope: {} });

    expect(resolved.view.features).toEqual({ a: true, b: true });
    expect(resolved.contributingViews.map((v) => v.id)).toEqual(["view.a", "view.b"]);
  });

  it("yields a stable hash for an empty lane", () => {
    const a = resolveConfigurationView({ views: [], scope: {} });
    const b = resolveConfigurationView({ views: [], scope: {} });

    expect(a.view).toEqual({});
    expect(a.resolvedViewSha).toBe(b.resolvedViewSha);
  });

  it("produces a different hash per scope", () => {
    const views = load(
      view("view.base", { scope: { level: "base" }, features: { a: true } }),
      view("org.acme", {
        scope: { level: "organization", organizationId: "org_acme" },
        features: { a: false },
      })
    );

    const base = resolveConfigurationView({ views, scope: {} });
    const org = resolveConfigurationView({ views, scope: { organizationId: "org_acme" } });

    expect(base.resolvedViewSha).not.toBe(org.resolvedViewSha);
  });

  it("rejects ambiguous organization views for one scope", () => {
    const views = load(
      view("org.one", { scope: { level: "organization", organizationId: "org_acme" } }),
      view("org.two", { scope: { level: "organization", organizationId: "org_acme" } })
    );

    expect(() =>
      resolveConfigurationView({ views, scope: { organizationId: "org_acme" } })
    ).toThrow(ConfigurationViewResolutionError);
  });
});

describe("repo view lane", () => {
  const repoRoot = join(import.meta.dirname, "../../..");

  it("loads config/fabric/views and resolves base → organization → user", () => {
    const views = loadConfigurationViewFiles(repoRoot);
    expect(views.length).toBeGreaterThan(0);

    const resolved = resolveConfigurationView({
      views,
      scope: { organizationId: "org_acme", userId: "usr_analyst" },
    });

    expect(resolved.contributingViews.map((v) => v.id)).toEqual([
      "view.base",
      "org.acme",
      "user.analyst",
    ]);
    expect(resolved.view.development).toEqual({ logLevel: "debug", hotReload: false });
    expect(resolved.view.deployment).toEqual({ region: "eu-west", failClosed: true });
  });
});

describe("validateConfigurationViews", () => {
  it("rejects authority keys — configuration never grants", () => {
    const entries = [
      view("org.acme", {
        scope: { level: "organization", organizationId: "org_acme" },
        grants: { "crm.account.update": "allow" },
      }),
    ];

    expect(() => validateConfigurationViews(entries)).toThrow(FabricValidationError);
    expect(() => validateConfigurationViews(entries)).toThrow(/authority keys are forbidden/);
  });

  it("rejects nested authority keys", () => {
    const entries = [
      view("org.acme", {
        scope: { level: "organization", organizationId: "org_acme" },
        projections: { entity_360: { roles: ["admin"] } },
      }),
    ];

    expect(() => validateConfigurationViews(entries)).toThrow(/authority keys are forbidden/);
  });

  it("rejects an organization view without organizationId", () => {
    const entries = [view("org.acme", { scope: { level: "organization" } })];

    expect(() => validateConfigurationViews(entries)).toThrow(/requires organizationId/);
  });

  it("rejects a user view without userId", () => {
    const entries = [
      view("user.analyst", { scope: { level: "user", organizationId: "org_acme" } }),
    ];

    expect(() => validateConfigurationViews(entries)).toThrow(/requires both organizationId and userId/);
  });

  it("rejects a base view that declares a scope id", () => {
    const entries = [
      view("view.base", { scope: { level: "base", organizationId: "org_acme" } }),
    ];

    expect(() => validateConfigurationViews(entries)).toThrow(/must not declare organizationId/);
  });

  it("rejects an organization view that declares userId", () => {
    const entries = [
      view("org.acme", {
        scope: { level: "organization", organizationId: "org_acme", userId: "usr_analyst" },
      }),
    ];

    expect(() => validateConfigurationViews(entries)).toThrow(/must not declare userId/);
  });

  it("rejects a missing extends reference", () => {
    const entries = [
      view("org.acme", { scope: { level: "organization", organizationId: "org_acme" } }, {
        extends: ["view.missing"],
      }),
    ];

    expect(() => validateConfigurationViews(entries)).toThrow(/reference not found: view.missing/);
  });

  it("rejects duplicate view ids", () => {
    const entries = [
      view("view.base", { scope: { level: "base" } }),
      view("view.base", { scope: { level: "base" } }),
    ];

    expect(() => validateConfigurationViews(entries)).toThrow(/duplicate id/);
  });
});
