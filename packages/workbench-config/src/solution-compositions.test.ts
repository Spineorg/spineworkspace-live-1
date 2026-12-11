import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  CROSS_CUTTING_ONTOLOGY_DOMAINS,
  CROSS_CUTTING_SOLUTION_ENTRIES,
  ONTOLOGY_DOMAIN_KEYS,
  SOLUTION_COMPOSITIONS,
  resolveSolutionComposition,
  solutionCompositionForEntry,
} from "./solution-compositions";
import { CANONICAL_SOLUTION_ENTRIES, resolveSolutionEntry } from "./solution-entry-contract";

describe("seven solution compositions (ADR-2026-11-16-06)", () => {
  it("defines seven compositions with unique ids and host labels", () => {
    expect(SOLUTION_COMPOSITIONS.map((item) => item.id)).toEqual([
      "executive",
      "sales",
      "success",
      "product",
      "finance",
      "operations",
      "marketing",
    ]);
    expect(new Set(SOLUTION_COMPOSITIONS.map((item) => item.hostLabel)).size).toBe(7);
  });

  it("places every Solution Entry Contract entry in exactly one composition or the cross-cutting set", () => {
    const placed = [
      ...SOLUTION_COMPOSITIONS.flatMap((item) => item.entries),
      ...CROSS_CUTTING_SOLUTION_ENTRIES,
    ];
    expect(new Set(placed).size).toBe(placed.length);
    expect([...placed].sort()).toEqual(
      CANONICAL_SOLUTION_ENTRIES.map((entry) => entry.publicSolutionSlug).sort()
    );
  });

  it("covers the 13 ontology domains once, keeping Legal and Platform cross-cutting", () => {
    const covered = [
      ...SOLUTION_COMPOSITIONS.flatMap((item) => item.ontologyDomains),
      ...CROSS_CUTTING_ONTOLOGY_DOMAINS,
    ];
    expect(new Set(covered).size).toBe(covered.length);
    expect([...covered].sort()).toEqual([...ONTOLOGY_DOMAIN_KEYS].sort());
  });

  it("routes each host label to its primary entry through the existing Solution Entry Contract", () => {
    for (const composition of SOLUTION_COMPOSITIONS) {
      expect(composition.entries).toContain(composition.primaryEntry);
      expect(resolveSolutionEntry(composition.hostLabel)?.publicSolutionSlug).toBe(
        composition.primaryEntry
      );
    }
  });

  it("mirrors the spine-schema DomainKey ontology", () => {
    const source = readFileSync(
      new URL("../../spine-schema/src/business-domain-coverage.ts", import.meta.url),
      "utf8"
    );
    const union = source.match(/export type DomainKey =([^;]+);/)?.[1] ?? "";
    expect([...union.matchAll(/"([A-Za-z]+)"/g)].map((match) => match[1])).toEqual([
      ...ONTOLOGY_DOMAIN_KEYS,
    ]);
  });

  it("resolves compositions by id or host and maps entries back", () => {
    expect(resolveSolutionComposition(" Success ")?.title).toBe("Customer Success & Support");
    expect(resolveSolutionComposition("unknown")).toBeNull();
    expect(resolveSolutionComposition(null)).toBeNull();
    expect(solutionCompositionForEntry("technical-account-success")?.id).toBe("success");
    expect(solutionCompositionForEntry("revops")?.id).toBe("sales");
    expect(solutionCompositionForEntry("legal")).toBeNull();
  });
});
