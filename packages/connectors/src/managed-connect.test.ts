import { describe, expect, it } from "vitest";
import { COMPOSIO_TOOLKITS } from "./composio-toolkits";
import {
  MANAGED_CONNECT_METHODS,
  MANAGED_CONNECTOR_COMPOSIO_SLUGS,
  managedConnectMethod,
  managedConnectorComposioSlug,
} from "./managed-connect";
import { MANAGED_CONNECTOR_DOMAINS, MANAGED_CONNECTOR_PROVISION } from "./managed-provision";

const toolkits = new Map(COMPOSIO_TOOLKITS.map((toolkit) => [toolkit.slug, toolkit]));
const managedIds = MANAGED_CONNECTOR_PROVISION.map((entry) => entry.id);

describe("managed connect methods", () => {
  it("classifies every managed connector exactly once", () => {
    expect(Object.keys(MANAGED_CONNECT_METHODS).sort()).toEqual([...managedIds].sort());
  });

  it("matches the generated Composio toolkit list", () => {
    for (const id of managedIds) {
      const toolkit = toolkits.get(MANAGED_CONNECTOR_COMPOSIO_SLUGS[id] ?? id);
      expect({ id, method: managedConnectMethod(id) }).toEqual({
        id,
        method: toolkit?.tier ?? "unavailable",
      });
    }
  });

  it("aliases only managed ids, and only to toolkits that exist", () => {
    for (const [id, slug] of Object.entries(MANAGED_CONNECTOR_COMPOSIO_SLUGS)) {
      expect(managedIds).toContain(id);
      expect(toolkits.has(slug)).toBe(true);
    }
  });

  it("returns an Integration Manager app slug only when a connector can connect", () => {
    for (const id of managedIds) {
      const slug = managedConnectorComposioSlug(id);
      if (managedConnectMethod(id) === "unavailable") expect(slug).toBeNull();
      else expect(slug).toMatch(/^[a-z0-9_]{1,64}$/);
    }
  });

  it("treats unknown ids as unavailable", () => {
    expect(managedConnectMethod("not-a-connector")).toBe("unavailable");
    expect(managedConnectorComposioSlug("not-a-connector")).toBeNull();
  });
});

describe("managed connector domains", () => {
  it("labels every domain the catalog uses, and no others", () => {
    const used = new Set(MANAGED_CONNECTOR_PROVISION.map((entry) => entry.domain));
    expect(new Set(MANAGED_CONNECTOR_DOMAINS.map((domain) => domain.id))).toEqual(used);
  });
});
