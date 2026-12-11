import { describe, expect, it } from "vitest";

import {
  assertContextRef,
  buildSwitchUrl,
  isDomainWorkbenchHost,
  parseSwitchQuery,
  SHARED_APPLICATIONS,
  switchTargets,
} from "./application-switching";

describe("application switching", () => {
  it("declares the seven shared applications once each", () => {
    expect(SHARED_APPLICATIONS).toHaveLength(7);
    const hosts = SHARED_APPLICATIONS.map((app) => app.host);
    expect(new Set(hosts).size).toBe(7);
  });

  it("does not offer a customer application without its entitlement", () => {
    const targets = switchTargets({ current: "human-workbench", entitlements: [] });
    const fabric = targets.find((target) => target.id === "spine-fabric")!;
    expect(fabric.href).toBeNull();
    expect(fabric.blockedBy).toBe("entitlement");
    const docs = targets.find((target) => target.id === "docs")!;
    expect(docs.href).toBe("https://docs.spineworkspace.com/");
  });

  it("links an application once the entitlement is present", () => {
    const targets = switchTargets({ current: "human-workbench", entitlements: ["spine-fabric", "ai-workbench"] });
    expect(targets.find((target) => target.id === "spine-fabric")!.href).toBe("https://fabric.spineworkspace.com/");
    expect(targets.find((target) => target.id === "agentic-home")!.href).toBe("https://ai.spineworkspace.com/");
    expect(targets.find((target) => target.id === "human-workbench")!.current).toBe(true);
  });

  it("keeps the operator console away from non-operators and identity hops out of the switcher", () => {
    const customer = switchTargets({ current: "human-workbench", entitlements: ["platform-console"] });
    expect(customer.find((target) => target.id === "admin")!.blockedBy).toBe("operator");
    expect(customer.some((target) => target.id === "one-auth")).toBe(false);
    const operator = switchTargets({ current: "human-workbench", entitlements: [], isOperator: true });
    expect(operator.find((target) => target.id === "admin")!.href).toBe("https://admin.spineworkspace.com/");
  });

  it("carries only an opaque reference and refuses raw identifiers", () => {
    expect(buildSwitchUrl("spine-fabric", { ref: "ctx_abc12345" })).toBe("https://fabric.spineworkspace.com/?ref=ctx_abc12345");
    expect(() => buildSwitchUrl("spine-fabric")).not.toThrow();
    expect(() => assertContextRef("account-42")).toThrow(/opaque/);
    expect(() => assertContextRef("ctx_short")).toThrow(/opaque/);
    expect(() => buildSwitchUrl("spine-fabric", { accountId: "42" } as never)).toThrow(/must not carry accountId/);
    expect(() => buildSwitchUrl("one-auth")).toThrow(/identity hop/);
  });

  it("rejects context in a switch URL instead of ignoring it", () => {
    expect(parseSwitchQuery("?ref=ctx_abc12345")).toEqual({ ref: "ctx_abc12345" });
    expect(parseSwitchQuery("")).toEqual({});
    expect(() => parseSwitchQuery("?accountId=42")).toThrow(/Unapproved switch parameter/);
    expect(() => parseSwitchQuery("?tenant=acme")).toThrow(/Unapproved switch parameter/);
    expect(() => parseSwitchQuery("?ref=plain")).toThrow(/opaque/);
  });

  it("distinguishes a domain Workbench host from a shared application host", () => {
    const domainHosts = ["cs.spineworkspace.com", "sales.spineworkspace.com"];
    expect(isDomainWorkbenchHost("cs.spineworkspace.com", domainHosts)).toBe(true);
    expect(isDomainWorkbenchHost("CS.spineworkspace.com:443", domainHosts)).toBe(true);
    expect(isDomainWorkbenchHost("fabric.spineworkspace.com", [...domainHosts, "fabric.spineworkspace.com"])).toBe(false);
  });
});
