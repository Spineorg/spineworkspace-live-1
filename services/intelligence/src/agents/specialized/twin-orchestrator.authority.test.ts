import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const source = readFileSync(
  join(dirname(fileURLToPath(import.meta.url)), "twin-orchestrator.ts"),
  "utf8"
);

describe("Twin orchestrator authority convergence (G33)", () => {
  it("does not invoke raw MCP provider mutation endpoints", () => {
    expect(source).not.toMatch(/mcp\.spineworkspace\.com\/invoke/);
    expect(source).not.toMatch(/roles:\s*\[\s*"Founder"\s*\]/);
  });

  it("documents playbook-only preparation boundary", () => {
    expect(source).toMatch(/Capability → Governance → Hermes/);
    expect(source).toMatch(/playbook_pending_execution/);
  });
});
