import { describe, it, expect } from "vitest";
import { isServiceAuthorized } from "./service-auth";

describe("service authorization", () => {
  it("allows development and test without a secret", () => {
    expect(isServiceAuthorized({ environment: "development" })).toBe(true);
    expect(isServiceAuthorized({ environment: "test" })).toBe(true);
  });

  it("denies production when no secret is configured", () => {
    // Previously this granted access, which left the governance surface and the
    // model-spending agent routes open whenever the binding was missing.
    expect(
      isServiceAuthorized({ environment: "production", presentedSecret: "anything" })
    ).toBe(false);
    expect(isServiceAuthorized({ environment: "production" })).toBe(false);
  });

  it("denies when the environment is unset and no secret is configured", () => {
    // An unset environment used to be treated as development.
    expect(isServiceAuthorized({})).toBe(false);
    expect(isServiceAuthorized({ presentedSecret: "guess" })).toBe(false);
  });

  it("requires a matching secret in production", () => {
    expect(
      isServiceAuthorized({
        environment: "production",
        configuredSecret: "s3cret",
        presentedSecret: "s3cret",
      })
    ).toBe(true);

    expect(
      isServiceAuthorized({
        environment: "production",
        configuredSecret: "s3cret",
        presentedSecret: "wrong",
      })
    ).toBe(false);

    expect(
      isServiceAuthorized({
        environment: "production",
        configuredSecret: "s3cret",
        presentedSecret: null,
      })
    ).toBe(false);
  });

  it("does not treat an empty configured secret as configured", () => {
    expect(
      isServiceAuthorized({
        environment: "production",
        configuredSecret: "",
        presentedSecret: "",
      })
    ).toBe(false);
  });
});
