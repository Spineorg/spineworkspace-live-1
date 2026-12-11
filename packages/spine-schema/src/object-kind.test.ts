import { describe, expect, it } from "vitest";

import {
  classify,
  createCanonicalObjectDefinition,
  getCanonicalEntities,
  getCanonicalObject,
  getWorkbench,
  registerCanonicalObject,
  ROOT_CONCEPTS,
  type CanonicalObjectDefinition,
} from "./index.js";

describe("canonical object classification", () => {
  it.each([
    ["Organization", "entity"],
    ["Person", "entity"],
    ["Opportunity", "entity"],
    ["Customer", "relationship_role"],
    ["Pipeline Stage", "state"],
    ["Health Score", "signal"],
    ["Meeting Occurred", "event"],
    ["Twin Recommendation", "proposal"],
    ["Source Record", "evidence"],
  ] as const)("classifies %s as %s", (candidateTypeName, expectedKind) => {
    expect(classify(candidateTypeName)).toBe(expectedKind);
  });

  it.each(["Customer", "Prospect", "Vendor", "Partner", "Employee"])(
    "classifies %s as a relationship role rather than a base entity",
    (candidateTypeName) => {
      expect(classify(candidateTypeName)).toBe("relationship_role");
    }
  );

  it("requires an explicit classification for an unreviewed noun", () => {
    expect(() => classify("Unreviewed Noun")).toThrow(
      'No canonical object kind is registered for "Unreviewed Noun"'
    );
  });

  it.each([
    ["Account", "entity"],
    ["Company", "entity"],
    ["Contact", "entity"],
    ["Deal", "entity"],
  ] as const)("classifies declared root source alias %s as %s", (sourceType, expectedKind) => {
    expect(
      createCanonicalObjectDefinition({
        id: sourceType.toLowerCase(),
        candidateTypeName: sourceType,
        hasDurableIdentity: true,
        hasLifecycle: true,
        sourceTypes: [sourceType],
        version: 1,
      }).kind
    ).toBe(expectedKind);
  });
});

describe("canonical entity admission", () => {
  it("exposes every declared canonical root immediately after import", () => {
    expect(getCanonicalEntities()).toEqual(Object.values(ROOT_CONCEPTS));
  });

  it("preserves a role classification even when its source has a lifecycle", () => {
    expect(
      createCanonicalObjectDefinition({
        id: "customer",
        candidateTypeName: "Customer",
        hasDurableIdentity: true,
        hasLifecycle: true,
        sourceTypes: ["CRM customer"],
        version: 1,
      })
    ).toEqual({
      id: "customer",
      kind: "relationship_role",
      hasDurableIdentity: true,
      hasLifecycle: true,
      sourceTypes: ["CRM customer"],
      version: 1,
    });
  });

  it("admits only durable lifecycle entities to the canonical entity registry", () => {
    const organization: CanonicalObjectDefinition = {
      id: "organization",
      kind: "entity",
      hasDurableIdentity: true,
      hasLifecycle: true,
      sourceTypes: ["Account", "Company"],
      version: 1,
    };
    const customer: CanonicalObjectDefinition = {
      id: "customer",
      kind: "relationship_role",
      hasDurableIdentity: false,
      hasLifecycle: false,
      sourceTypes: ["Customer"],
      version: 1,
    };

    registerCanonicalObject(organization);
    registerCanonicalObject(customer);

    expect(getCanonicalObject("organization")).toEqual(organization);
    expect(getCanonicalObject("customer")).toEqual(customer);
    expect(getCanonicalEntities()).toContainEqual(organization);
    expect(getCanonicalEntities()).not.toContainEqual(customer);
  });

  it.each([
    ["missing durable identity", false, true],
    ["missing lifecycle", true, false],
  ])("rejects an entity %s", (_caseName, hasDurableIdentity, hasLifecycle) => {
    const incompleteEntity: CanonicalObjectDefinition = {
      id: `organization-${_caseName}`,
      kind: "entity",
      hasDurableIdentity,
      hasLifecycle,
      sourceTypes: ["Organization"],
      version: 1,
    };

    expect(() => registerCanonicalObject(incompleteEntity)).toThrow(
      "Canonical entities require durable identity and lifecycle metadata"
    );
  });
});

describe("resolved workbenches", () => {
  it("exposes only admitted entity references as entity types", () => {
    const founder = getWorkbench("founder");

    // Founder workbench has union access to all entity types
    expect(founder?.entityTypes).toEqual([
      "Organization",
      "Project",
      "Objective",
      "Outcome",
      "Knowledge",
      "Decision",
      "Signal",
    ]);
  });
});
