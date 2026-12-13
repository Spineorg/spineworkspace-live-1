import { describe, expect, it } from "vitest";
import {
  activateRuntimeBindings,
  compileRuntimeWiring,
  resolveRuntimeBindings,
  restrictBootstrapRuntimeWiring,
  selectActivatedRuntimeRoute,
} from "./runtime-wiring";

describe("Runtime Wiring boundary", () => {
  it("does not route an active registry connection that tenant configuration did not declare", () => {
    const compiled = compileRuntimeWiring(
      restrictBootstrapRuntimeWiring(["slack"], "tenant-spine-runtime-wiring:v7:2026-07-14")
    );
    const manifest = activateRuntimeBindings(
      resolveRuntimeBindings(compiled, [
        { providerConfigKey: "slack", connectionId: "tenant-a:slack", status: "active" },
        { providerConfigKey: "salesforce", connectionId: "tenant-a:salesforce", status: "active" },
      ]),
      "2026-07-14T00:00:00.000Z"
    );

    expect(selectActivatedRuntimeRoute(manifest, "slack.message.send")).toMatchObject({
      providerConfigKey: "slack",
      connectionId: "tenant-a:slack",
    });
    expect(selectActivatedRuntimeRoute(manifest, "salesforce.account.update")).toBeNull();
    expect(Object.isFrozen(manifest)).toBe(true);
    expect(Object.isFrozen(manifest.bindings)).toBe(true);
  });

  it("does not activate an explicitly configured connection unless its registry lifecycle is active", () => {
    const compiled = compileRuntimeWiring(
      restrictBootstrapRuntimeWiring(["slack"], "tenant-spine-runtime-wiring:v8:2026-07-14")
    );
    const manifest = activateRuntimeBindings(
      resolveRuntimeBindings(compiled, [
        { providerConfigKey: "slack", connectionId: "tenant-a:slack", status: "revoked" },
      ]),
      "2026-07-14T00:00:00.000Z"
    );

    expect(manifest.bindings).toEqual([]);
    expect(selectActivatedRuntimeRoute(manifest, "slack.message.send")).toBeNull();
  });

  it("cannot select a provider that is absent from the activated manifest", () => {
    const compiled = compileRuntimeWiring(
      restrictBootstrapRuntimeWiring(["jira"], "tenant-spine-runtime-wiring:v9:2026-07-14")
    );
    const manifest = activateRuntimeBindings(
      resolveRuntimeBindings(compiled, [
        { providerConfigKey: "jira", connectionId: "tenant-a:jira", status: "connected" },
        { providerConfigKey: "gmail", connectionId: "tenant-a:gmail", status: "connected" },
      ]),
      "2026-07-14T00:00:00.000Z"
    );

    expect(selectActivatedRuntimeRoute(manifest, "jira.issue.create")).toMatchObject({
      provider: "jira",
      providerConfigKey: "jira",
    });
    expect(selectActivatedRuntimeRoute(manifest, "gmail.message.send")).toBeNull();
    expect(selectActivatedRuntimeRoute(manifest, "provider.catalog.discover")).toBeNull();
  });
});
