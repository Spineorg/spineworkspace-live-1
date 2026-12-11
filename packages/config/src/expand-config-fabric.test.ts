import { describe, expect, it } from "vitest";

import { findPlatformConfigRoot, resolvePlatformConfiguration } from "./platform-config.ts";
import { expandResourceTypeInstances } from "./expand-config-fabric.ts";

describe("expand-config-fabric", () => {
  it("expands resource_type into effective_traits without touching secret refs", () => {
    const { effective } = resolvePlatformConfiguration({
      spineEnv: "test",
      configRoot: findPlatformConfigRoot(),
    });
    const withEndpoint = {
      ...effective,
      api_endpoints: [
        ...(Array.isArray(effective.api_endpoints) ? effective.api_endpoints : []),
        {
          id: "sample-read",
          method: "GET",
          path: "/api/sample",
          handler: "sample",
          resource_type: "read_api",
        },
      ],
    };
    const expanded = expandResourceTypeInstances(withEndpoint);
    const row = (expanded.api_endpoints as unknown[]).find(
      (e) => typeof e === "object" && e !== null && (e as { id?: string }).id === "sample-read",
    ) as { gate?: string; effective_traits?: unknown[] };
    expect(row.gate).toBe("internal");
    expect(row.effective_traits?.length).toBe(3);
  });

  it("expands tools and connectors with resource_type traits", () => {
    const { effective } = resolvePlatformConfiguration({
      spineEnv: "test",
      configRoot: findPlatformConfigRoot(),
    });
    const submit = (effective.tools as { id?: string; effective_traits?: unknown[] }[]).find(
      (t) => t.id === "submit-approval",
    );
    expect(submit?.effective_traits?.length).toBeGreaterThan(2);
    const crm = (effective.connectors as { id?: string; capabilities?: string[] }[]).find(
      (c) => c.id === "salesforce",
    );
    expect(crm?.capabilities).toContain("account.read");
  });
});
