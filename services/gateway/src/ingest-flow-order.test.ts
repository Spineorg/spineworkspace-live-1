import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

/**
 * Canon: Flow D (host binding / host-report) must be reachable before Nango-backed
 * payload ingestion paths in the integrations router.
 */
describe("ingest flow ordering (integrations router)", () => {
  it("registers host-report before Nango client creation", () => {
    const here = dirname(fileURLToPath(import.meta.url));
    const src = readFileSync(join(here, "integrations.ts"), "utf8");
    const routerStart = src.indexOf("export async function routeIntegrationRequest");
    const slice = src.slice(routerStart);
    const hostReport = slice.indexOf('path === "/host-report"');
    const nango = slice.indexOf("const nango = createNangoClient");
    expect(hostReport).toBeGreaterThan(-1);
    expect(nango).toBeGreaterThan(-1);
    expect(hostReport).toBeLessThan(nango);
  });
});
