import { rm } from "node:fs/promises";
import { chromium, type Browser } from "playwright";
import type { PreviewServer } from "vite";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { getServiceInventory, getTopology } from "@spineworkspace/service-management/inventory";
import { buildApp, horizontalOverflow, openScreen, serveApp, watchErrors } from "./support";

const screens = [
  { route: "overview", heading: "Overview" },
  { route: "services", heading: "Services" },
  { route: "topology", heading: "Topology" },
  { route: "runners", heading: "Runners" },
  { route: "observations", heading: "Observations" },
  { route: "cloudflare", heading: "Cloudflare" },
  { route: "models", heading: "Models" },
  { route: "executions", heading: "Executions" },
  { route: "secrets", heading: "Secrets" },
];

let outDir: string;
let server: PreviewServer;
let url: string;
let browser: Browser;

beforeAll(async () => {
  outDir = await buildApp(null);
  ({ server, url } = await serveApp(outDir));
  browser = await chromium.launch();
});

afterAll(async () => {
  await browser?.close();
  await server?.close();
  if (outDir) await rm(outDir, { recursive: true, force: true });
});

describe.each([375, 1440])("every screen at %i px", (width) => {
  it.each(screens)("$route shows its heading with no console errors and no horizontal overflow", async ({ route, heading }) => {
    const page = await browser.newPage({ viewport: { width, height: 900 } });
    const errors = watchErrors(page);
    await openScreen(page, url, route);
    await expect(page.getByRole("heading", { level: 1 }).textContent()).resolves.toBe(heading);
    expect(await horizontalOverflow(page)).toBeLessThanOrEqual(0);
    expect(errors).toEqual([]);
    await page.close();
  });
});

describe("declared data without an API", () => {
  it("Services lists every declared service", async () => {
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
    await openScreen(page, url, "services");
    const listed = await page.locator("[data-service-id]").evaluateAll((rows) => rows.map((row) => row.getAttribute("data-service-id")));
    expect(listed.sort()).toEqual(getServiceInventory().services.map((service) => service.id).sort());
    await page.close();
  });

  it("Topology shows one node per service or binding target and one edge per declared binding or dependency", async () => {
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
    await openScreen(page, url, "topology");
    const topology = getTopology();
    const nodes = await page.locator("[data-node]").evaluateAll((items) => items.map((item) => item.getAttribute("data-node")));
    const edges = await page.locator("[data-edge]").evaluateAll((items) => items.map((item) => item.getAttribute("data-edge")));
    expect(nodes.sort()).toEqual(topology.nodes.map((node) => node.id).sort());
    expect(edges.sort()).toEqual(topology.edges.map((edge) => `${edge.from}->${edge.to}`).sort());
    await page.close();
  });

  it.each(["cloudflare", "models", "executions", "secrets"])("%s says the API is not connected", async (route) => {
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
    await openScreen(page, url, route);
    await expect(page.locator(`main[data-screen="${route}"]`).getAttribute("data-state")).resolves.toBe("api_not_connected");
    await page.getByText("API not connected").first().waitFor();
    await page.close();
  });
});
