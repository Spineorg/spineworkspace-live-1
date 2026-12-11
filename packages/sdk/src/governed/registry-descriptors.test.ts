import {
  REGISTRY_CATEGORIES as PLATFORM_CATEGORIES,
  UNIFIED_MCP_REGISTRY_CATALOG,
} from "@spineworkspace/capability";
import { expect, it } from "vitest";
import { REGISTRY_CATEGORIES, SDK_REGISTERED_CAPABILITIES } from "./registry-descriptors";
import { SDK_INVOKE_CAPABILITY_IDS } from "./registry";

// The published SDK carries its own copy of these descriptors (it may not depend on a private package at
// runtime). This test is the only link back to the platform registry: it fails when the two drift.
it("describes every capability it wires exactly as the unified registry catalog does", () => {
  const catalog = new Map(UNIFIED_MCP_REGISTRY_CATALOG.map((entry) => [entry.id, entry]));
  expect(SDK_REGISTERED_CAPABILITIES.map(({ id }) => id)).toEqual([...SDK_INVOKE_CAPABILITY_IDS]);
  for (const descriptor of SDK_REGISTERED_CAPABILITIES) {
    const entry = catalog.get(descriptor.id);
    expect(entry, descriptor.id).toBeDefined();
    const { id, title, description, profile, category, requiresApproval, riskClass, route } = entry!;
    expect(descriptor).toEqual(
      Object.fromEntries(
        Object.entries({ id, title, description, profile, category, requiresApproval, riskClass, route }).filter(
          ([, value]) => value !== undefined
        )
      )
    );
  }
  expect([...REGISTRY_CATEGORIES]).toEqual([...PLATFORM_CATEGORIES]);
});
