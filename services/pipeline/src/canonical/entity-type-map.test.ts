/**
 * Entity Type Map Tests — G-20 (FEAT-004)
 *
 * Confirms the domain -> canonical-type mapping, in particular that a
 * `work` domain type resolves to the first-class canonical `Work` concept
 * (Canon 6.1 §8). Also covers the work-item aliases that resolve to Work.
 */

import { describe, it, expect } from "vitest";
import { getCanonicalType, getTypeMapping, ENTITY_TYPE_MAP } from "./entity-type-map";

describe("entity-type-map — Work identity (G-20)", () => {
  it("maps `work` -> canonical 'Work'", () => {
    expect(getCanonicalType("work")).toBe("Work");
  });

  it("is case-insensitive for `work`", () => {
    expect(getCanonicalType("Work")).toBe("Work");
    expect(getCanonicalType("WORK")).toBe("Work");
  });

  it("resolves work-item aliases to canonical 'Work'", () => {
    // Existing CS renewal work maps to Work.
    expect(getCanonicalType("renewal")).toBe("Work");
    // Additive work-item aliases (FEAT-004).
    expect(getCanonicalType("work_item")).toBe("Work");
    expect(getCanonicalType("action_item")).toBe("Work");
    expect(getCanonicalType("intervention")).toBe("Work");
  });

  it("still maps the other first-class chain types (Signal, KPI)", () => {
    expect(getCanonicalType("signal")).toBe("Signal");
    expect(getCanonicalType("kpi")).toBe("KPI");
    expect(getCanonicalType("goal")).toBe("Goal");
  });

  it("returns a full mapping for `work` with no forced inheritance", () => {
    const mapping = getTypeMapping("work");
    expect(mapping).toBeDefined();
    expect(mapping?.canonical_type).toBe("Work");
    expect(Array.isArray(mapping?.inherits_from)).toBe(true);
  });

  it("maps mail, calendar, and document tools onto fabric types the twin can read", () => {
    expect(getCanonicalType("email")).toBe("Conversation");
    expect(getCanonicalType("event")).toBe("Meeting");
    expect(getCanonicalType("calendar_event")).toBe("Meeting");
    expect(getCanonicalType("file")).toBe("Knowledge");
    expect(getCanonicalType("page")).toBe("Knowledge");
    expect(getCanonicalType("contact")).toBe("Person");
    expect(getCanonicalType("account")).toBe("Account");
    expect(getCanonicalType("deal")).toBe("Opportunity");
  });

  it("does not classify an unknown source type as Asset", () => {
    expect(getCanonicalType("totally_unknown_type")).toBeNull();
  });

  it("keeps every work alias present in the map", () => {
    for (const alias of ["work", "work_item", "action_item", "intervention", "renewal"]) {
      expect(ENTITY_TYPE_MAP[alias]?.canonical_type).toBe("Work");
    }
  });
});
