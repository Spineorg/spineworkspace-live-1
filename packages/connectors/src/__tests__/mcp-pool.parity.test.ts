import { describe, expect, it } from "vitest";
import { existsSync, readFileSync } from "node:fs";
import { resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { buildCustomerZeroManifest, buildDevManifest, getEnabledServers } from "../mcp-pool";

/**
 * P2.5 — External-profile parity and anti-leakage guardrails.
 *
 * Canon: external tenants receive only the public MCP contract (29 governed
 * tools), scoped OAuth, and mandatory approval. Internal tools never appear
 * in a public catalog snapshot. These assertions run against the ACTUAL
 * catalog artifacts on disk — not literals — so drift fails CI.
 */

const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "../../../..");

interface CatalogTool {
  name: string;
  description?: string;
  annotations?: { readOnlyHint?: boolean; destructiveHint?: boolean };
}

function loadPublicCatalog(): { name: string; tools: CatalogTool[] } {
  const raw = readFileSync(resolve(REPO_ROOT, "services/mcp-connector/tool-manifest.json"), "utf-8");
  return JSON.parse(raw);
}

// Internal/diagnostic surface that must NEVER appear in the public catalog.
const INTERNAL_ONLY_TOOL_PATTERNS = [
  /diagnos/i,
  /debug/i,
  /admin/i,
  /internal/i,
  /impersonat/i,
  /raw_sql/i,
  /drop_/i,
  /truncate_/i,
  /bypass/i,
  /^test_/,
];

describe("P2.5: external-profile parity and anti-leakage", () => {
  const catalog = loadPublicCatalog();

  it("public MCP catalog is served from the canonical remote runtime artifact", () => {
    expect(catalog.name).toBe("iw-spine-network");
    expect(catalog.tools).toBeDefined();
  });

  it("public catalog exposes exactly the canonical 29 governed tools", () => {
    expect(catalog.tools).toHaveLength(29);
  });

  it("no internal-only or diagnostic tool leaks into the public catalog", () => {
    const leaked = catalog.tools.filter((tool) =>
      INTERNAL_ONLY_TOOL_PATTERNS.some((pattern) => pattern.test(tool.name))
    );
    expect(leaked).toEqual([]);
  });

  it("every public tool declares governance annotations", () => {
    const unannotated = catalog.tools.filter(
      (tool) =>
        !tool.annotations ||
        typeof tool.annotations.readOnlyHint !== "boolean" ||
        typeof tool.annotations.destructiveHint !== "boolean"
    );
    expect(unannotated).toEqual([]);
  });

  it("no public tool is silently both read-only and destructive", () => {
    const contradictory = catalog.tools.filter(
      (tool) => tool.annotations?.readOnlyHint && tool.annotations?.destructiveHint
    );
    expect(contradictory).toEqual([]);
  });

  it("Twin tools never grant direct execution authority", () => {
    const twinTools = catalog.tools.filter((t) => ["ask_twin", "assign_twin"].includes(t.name));
    expect(twinTools).toHaveLength(2);
    // Both must be non-destructive — Twin prepares, never executes.
    for (const tool of twinTools) {
      expect(tool.annotations?.destructiveHint).toBe(false);
    }
  });

  it("approve_action is the only destructive human-approval gate", () => {
    const destructive = catalog.tools.filter(
      (t) => t.annotations?.destructiveHint && !t.annotations?.readOnlyHint
    );
    // approve_action is the single destructive human-approval gate in the
    // public runtime catalog. prepare_action only stages; store_in_spine
    // writes go through governed promotion, not direct destruction.
    expect(destructive.map((t) => t.name).sort()).toEqual(["approve_action"]);
  });

  it("MCP Pool manifests expose only the canonical IW bridge (no standalone server)", () => {
    for (const manifest of [buildDevManifest(), buildCustomerZeroManifest()]) {
      const iwServers = manifest.servers.filter((s) => s.category === "spineworkspace");
      const bridgeServers = iwServers.filter((s) => s.id === "iw-mcp");
      // Exactly one canonical bridge per profile — no standalone pool server.
      expect(bridgeServers).toHaveLength(1);
      expect(bridgeServers[0].transport.type).toBe("stdio");
      expect(bridgeServers[0].transport.args[0]).toMatch(/bridge\.mjs$/);
    }
  });

  it("tenant identity in pool manifests is server-owned, not client-supplied", () => {
    const cz = buildCustomerZeroManifest();
    expect(cz.tenantId).toBe("iw-customer-zero");
    const bridge = getEnabledServers(cz).find((s) => s.id === "iw-mcp");
    expect(bridge?.transport.type === "stdio").toBe(true);
    if (bridge?.transport.type === "stdio") {
      expect(bridge.transport.env?.SPINEWORKSPACE_TENANT_ID).toBe("iw-customer-zero");
    }
  });

  it("the deprecated standalone server definition is retired; the remote runtime is the one definition", () => {
    // mcp/server.json (deprecated, quarantined) was archived on 2026-11-26; see docs/operations/archived-folders.md.
    expect(existsSync(resolve(REPO_ROOT, "mcp/server.json"))).toBe(false);
    const remote = JSON.parse(readFileSync(resolve(REPO_ROOT, "services/mcp-connector/tool-manifest.json"), "utf-8"));
    expect(remote.deprecated).not.toBe(true);
  });
});
