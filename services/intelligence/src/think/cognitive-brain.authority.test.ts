import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const source = readFileSync(
  join(dirname(fileURLToPath(import.meta.url)), "cognitive-brain.ts"),
  "utf8"
);

describe("cognitive-brain authority (SEC-02)", () => {
  it("Flow C does not call memory.upsert_org or fabricate org-memory approval", () => {
    expect(source).not.toMatch(/memory\.upsert_org/);
    expect(source).not.toMatch(/governance_state:\s*["']approved["']/);
    expect(source).not.toMatch(/roles:\s*\[\s*"Admin"\s*\]/);
    expect(source).toMatch(/memory\.propose/);
  });

  it("Twin act does not dispatch through ACT worker", () => {
    expect(source).not.toMatch(/env\.ACT\.fetch/);
    expect(source).not.toMatch(/ACT\.fetch/);
  });

  it("Twin act execution paths are Govern → Hermes only", () => {
    expect(source).toMatch(/executeTwinActViaGovernedChain/);
    expect(source).toMatch(/executeTwinGovernedAct/);
    expect(source).toMatch(/govern_prepare_hermes/);
  });
});
