import { describe, expect, it } from "vitest";

import { applicationSessionScope, SESSION_HOSTS, sharedDomainCookie } from "./session-scope";

describe("session scope", () => {
  it("gives every application its own cookie name, purpose and host", () => {
    const apps = Object.keys(SESSION_HOSTS) as (keyof typeof SESSION_HOSTS)[];
    const names = apps.map((app) => applicationSessionScope(app).cookieName);
    const purposes = apps.map((app) => applicationSessionScope(app).purpose);
    expect(new Set(names).size).toBe(apps.length);
    expect(new Set(purposes).size).toBe(apps.length);
    const cs = applicationSessionScope("human-workbench", { production: true });
    expect(cs).toMatchObject({ host: "cs.spineworkspace.com", httpOnly: true, secure: true, sameSite: "strict", path: "/" });
  });

  it("never shares a cookie across applications by default", () => {
    const cs = applicationSessionScope("human-workbench").cookieName;
    const ai = applicationSessionScope("agentic-home").cookieName;
    expect(cs).not.toBe(ai);
    expect(applicationSessionScope("human-workbench").purpose).not.toBe(applicationSessionScope("agentic-home").purpose);
  });

  it("refuses a shared-domain cookie without an approver, an ADR or revocation", () => {
    const hosts = ["cs.spineworkspace.com", "ai.spineworkspace.com"];
    expect(() => sharedDomainCookie({ domain: "spineworkspace.com", hosts })).toThrow(/named approver and an ADR/);
    expect(() => sharedDomainCookie({ domain: "spineworkspace.com", hosts, approvedBy: "founder", adr: "ADR-x" })).toThrow(/revocation/);
    expect(() => sharedDomainCookie({ domain: "spineworkspace.com", hosts: [hosts[0]], approvedBy: "founder", adr: "ADR-x", revocation: () => {} })).toThrow(/fewer than two/);
    expect(() => sharedDomainCookie({ domain: "spineworkspace.com", hosts: [...hosts, "legacy.spineworkspace.com"], approvedBy: "founder", adr: "ADR-x", revocation: () => {} })).toThrow(/not an approved workspace host/);
    expect(() => sharedDomainCookie({ domain: "example.com", hosts, approvedBy: "founder", adr: "ADR-x", revocation: () => {} })).toThrow(/registrable domain/);
    expect(() => sharedDomainCookie({ domain: "spineworkspace.com", hosts, approvedBy: "founder", adr: "ADR-x", revocation: () => {}, sameSite: "none" })).toThrow(/sameSite=none/);
    expect(() => sharedDomainCookie({ domain: "spineworkspace.com", hosts, approvedBy: "founder", adr: "ADR-x", revocation: () => {}, maxAgeSeconds: 999999 })).toThrow(/lifetime/);
  });

  it("returns a hardened cookie only when every condition is met", () => {
    const cookie = sharedDomainCookie({ domain: ".spineworkspace.com", hosts: ["cs.spineworkspace.com", "ai.spineworkspace.com"], approvedBy: "founder", adr: "ADR-2026-12-02-04", revocation: () => {} });
    expect(cookie).toMatchObject({ domain: "spineworkspace.com", httpOnly: true, secure: true, sameSite: "strict", cookieName: "spine_estate_session" });
    expect(cookie.maxAgeSeconds).toBe(3600);
  });
});
