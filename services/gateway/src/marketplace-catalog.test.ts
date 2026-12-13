import { readFileSync } from "node:fs";
import { URL as NodeURL } from "node:url";

import type { Marketplace as PublishedMarketplace } from "@spineworkspace/sdk";
import { describe, expect, it } from "vitest";

import { buildMarketplace, MARKETPLACE_VERSION } from "@spineworkspace/connectors/marketplace";
import { getConnectorCatalog } from "./workspace-spine";

const internal = {
  spineNetwork: { id: "iw-spine-network", name: "Spine Network", description: "d", endpoint: "https://mcp.spineworkspace.com/mcp" },
  accelerators: [{ id: "acc", name: "Accelerator", required_connector_ids: ["hubspot"] }],
  mcpTools: [{ id: "tool", name: "Tool", description: "t", required_connector_ids: [] }],
};

describe("published marketplace", () => {
  const marketplace = buildMarketplace(internal);

  it("publishes the curated external inventory and Spine's own internal offer", () => {
    expect(marketplace.version).toBe(MARKETPLACE_VERSION);
    expect(marketplace.counts).toMatchObject({ apps: 191, aiHosts: 9, mcpServers: 15, accelerators: 1, mcpTools: 1 });
    expect(marketplace.external.aiHosts.map((host) => host.name)).toContain("Claude");
    expect(marketplace.internal.spineNetwork).toMatchObject({ endpoint: "https://mcp.spineworkspace.com/mcp", authorization: "oauth" });
  });

  it("says how each app connects, and that an app with no route is not available yet", () => {
    const byId = (id: string) => marketplace.external.apps.find((app) => app.id === id)!;
    expect(byId("salesforce").routes).toEqual(["spine-connector", "composio-managed"]);
    expect(byId("tally").routes).toEqual(["spine-connector"]);
    expect(byId("leadsquared")).toMatchObject({ routes: [], availability: "not_available_yet" });
    // No live read has been observed for any tenant, so the marketplace claims none (VERIFIED_LIVE_READ_CONNECTOR_IDS is empty).
    expect(marketplace.external.apps.filter((app) => app.liveRead).map((app) => app.id).sort()).toEqual([]);
    for (const app of marketplace.external.apps) expect(app.availability === "available").toBe(app.routes.length > 0);
  });

  it("never presents a listing as a connection", () => {
    const text = JSON.stringify(marketplace).toLowerCase();
    expect(text).not.toMatch(/"connected"|"status":"connected"/);
    for (const server of marketplace.external.mcpServers) expect(server.registration).toBe("not_registered");
    expect(marketplace.internal.capabilities.published).toBe(false);
  });

  it("is served inside the public connector catalog without changing its existing sections", async () => {
    const response = await getConnectorCatalog({ DB: {} } as never);
    const body = (await response.json()) as Record<string, unknown> & { marketplace: ReturnType<typeof buildMarketplace> };
    expect(Object.keys(body)).toEqual(expect.arrayContaining(["connectors", "total", "catalogSize", "accelerators", "mcpServers", "mcpTools", "marketplace"]));
    expect(body.marketplace.counts.apps).toBe(191);
    expect(body.marketplace.internal.spineNetwork?.id).toBe("iw-spine-network");
  });

  it("matches the types the public sdk gives applications", () => {
    const published: PublishedMarketplace = marketplace;
    expect(published.counts.apps).toBe(marketplace.external.apps.length);
  });

  it("names a local host adapter family for every AI host, or says it connects only remotely", () => {
    const REMOTE_ONLY = new Set(["github-copilot", "microsoft-365-copilot"]);
    const adapters = JSON.parse(readFileSync(new NodeURL("../../../config/hosts/host-adapters.json", import.meta.url), "utf8")) as {
      adapters: Array<{ id: string; host_family: string | null }>;
    };
    const families = new Set(adapters.adapters.map((adapter) => adapter.host_family).filter(Boolean));
    const missing = marketplace.external.aiHosts.map((host) => host.id).filter((id) => !families.has(id) && !REMOTE_ONLY.has(id));
    expect(missing).toEqual([]);
  });
});
