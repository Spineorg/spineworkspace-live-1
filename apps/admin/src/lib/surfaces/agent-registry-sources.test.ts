import { describe, expect, it } from "vitest";
import { AGENT_REGISTRY_COUNT_NOTE, AGENT_REGISTRY_SOURCES } from "./agent-registry-sources";

describe("agent registry sources", () => {
  it("names all three duplicated registries, each with its own provenance", () => {
    expect(AGENT_REGISTRY_SOURCES.map((source) => source.id)).toEqual([
      "spine-bootstrap",
      "pipeline",
      "mcp-connector",
    ]);
    const provenance = AGENT_REGISTRY_SOURCES.map((source) => source.provenance);
    expect(new Set(provenance).size).toBe(provenance.length);
  });

  it("has exactly one registry with a category column, and it is single-valued", () => {
    const withCategory = AGENT_REGISTRY_SOURCES.filter((source) => source.categoryField !== "none");
    expect(withCategory).toHaveLength(1);
    expect(withCategory[0]?.id).toBe("pipeline");
    expect(withCategory[0]?.categoryField).toContain("single-valued");
  });

  it("declares that the console reads none of them, so it can report no count", () => {
    expect(AGENT_REGISTRY_SOURCES.every((source) => source.consoleReadPath === "none")).toBe(true);
  });

  it("explains why no total is shown instead of inventing a counting convention", () => {
    expect(AGENT_REGISTRY_COUNT_NOTE).toMatch(/No fleet total/);
    expect(AGENT_REGISTRY_COUNT_NOTE).toMatch(/owner/);
  });
});
