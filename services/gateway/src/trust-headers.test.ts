import { describe, expect, it } from "vitest";
import { accessLevelForRole, GATEWAY_TRUST_HEADERS, stripClientTrustHeaders } from "./trust-headers";

describe("accessLevelForRole", () => {
  it("maps verified membership roles to access levels", () => {
    expect(accessLevelForRole("owner")).toBe("admin");
    expect(accessLevelForRole("Admin")).toBe("admin");
    expect(accessLevelForRole("member")).toBe("operate");
    expect(accessLevelForRole("editor")).toBe("operate");
    expect(accessLevelForRole("viewer")).toBe("read");
    expect(accessLevelForRole("Host")).toBe("read");
    expect(accessLevelForRole("")).toBe("read");
    expect(accessLevelForRole(undefined)).toBe("read");
  });
});

describe("stripClientTrustHeaders", () => {
  it("removes every trust header and keeps ordinary headers", () => {
    const headers = new Headers({ "content-type": "application/json", authorization: "Bearer x" });
    for (const name of GATEWAY_TRUST_HEADERS) headers.set(name, "forged");
    stripClientTrustHeaders(headers);
    for (const name of GATEWAY_TRUST_HEADERS) expect(headers.get(name)).toBeNull();
    expect(headers.get("content-type")).toBe("application/json");
    expect(headers.get("authorization")).toBe("Bearer x");
  });

  it("includes x-host-adapter in GATEWAY_TRUST_HEADERS and strips caller-supplied x-host-adapter", () => {
    expect(GATEWAY_TRUST_HEADERS).toContain("x-host-adapter");
    const headers = new Headers({ "x-host-adapter": "chatgpt" });
    stripClientTrustHeaders(headers);
    expect(headers.get("x-host-adapter")).toBeNull();
  });
});
