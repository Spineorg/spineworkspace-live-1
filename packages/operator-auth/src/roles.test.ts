import { describe, expect, it } from "vitest";
import {
  OPERATOR_ROLES,
  OPERATOR_SCOPES,
  isOperatorRole,
  roleHasScope,
  scopesForRole,
} from "./roles";

describe("operator role vocabulary", () => {
  it("does not treat customer roles as operator roles", () => {
    // A customer administrator holds `admin` inside their own organization.
    // That must never resolve to an operator grant.
    for (const customerRole of ["admin", "owner", "member", "user", "super_admin", "viewer"]) {
      expect(isOperatorRole(customerRole)).toBe(false);
    }
  });

  it("accepts only the declared operator roles", () => {
    for (const role of OPERATOR_ROLES) {
      expect(isOperatorRole(role)).toBe(true);
    }
    expect(isOperatorRole(undefined)).toBe(false);
    expect(isOperatorRole(null)).toBe(false);
    expect(isOperatorRole(42)).toBe(false);
  });

  it("keeps customer content out of every read-only role", () => {
    for (const role of ["operator_viewer", "operator_support"] as const) {
      expect(roleHasScope(role, "data:content")).toBe(false);
      expect(roleHasScope(role, "support:content")).toBe(false);
    }
  });

  it("gives support the ability to open a grant but not to read content", () => {
    expect(roleHasScope("operator_support", "support:grant")).toBe(true);
    expect(roleHasScope("operator_support", "support:content")).toBe(false);
  });

  it("reserves content, security writes and publishing for the owner role", () => {
    for (const scope of ["data:content", "support:content", "security:write", "release:publish"] as const) {
      expect(roleHasScope("operator_owner", scope)).toBe(true);
      expect(roleHasScope("operator_admin", scope)).toBe(false);
    }
  });

  it("never grants a scope outside the declared vocabulary", () => {
    const declared = new Set<string>(OPERATOR_SCOPES);
    for (const role of OPERATOR_ROLES) {
      for (const scope of scopesForRole(role)) {
        expect(declared.has(scope)).toBe(true);
      }
    }
  });

  it("makes every role a superset of the read-only baseline", () => {
    const baseline = scopesForRole("operator_viewer");
    for (const role of OPERATOR_ROLES) {
      const scopes = scopesForRole(role);
      for (const scope of baseline) {
        expect(scopes).toContain(scope);
      }
    }
  });
});
