import { describe, expect, it } from "vitest";

import { corsPreflight, publicFormPreflight, ensureCredentialedCors } from "./cors-policy";

const allowed = ["https://account-success.test.spineworkspace.com", "https://app.spineworkspace.com"];
const req = (origin?: string) =>
  new Request("https://gateway.test.spineworkspace.com/api/v1/projections/profile", {
    headers: origin ? { Origin: origin } : {},
  });
const res = (headers: Record<string, string>) => new Response("{}", { headers });

describe("ensureCredentialedCors", () => {
  it("adds credentials + Vary for an echoed, allowlisted origin", () => {
    const origin = "https://account-success.test.spineworkspace.com";
    const out = ensureCredentialedCors(res({ "Access-Control-Allow-Origin": origin }), req(origin), allowed);
    expect(out.headers.get("Access-Control-Allow-Credentials")).toBe("true");
    expect(out.headers.get("Vary")).toBe("Origin");
  });

  it("does not duplicate an existing Vary: Origin", () => {
    const origin = "https://app.spineworkspace.com";
    const out = ensureCredentialedCors(
      res({ "Access-Control-Allow-Origin": origin, Vary: "Accept, Origin" }),
      req(origin),
      allowed
    );
    expect(out.headers.get("Vary")).toBe("Accept, Origin");
  });

  it("never adds credentials for wildcard, mismatched or non-allowlisted origins", () => {
    const wildcard = ensureCredentialedCors(res({ "Access-Control-Allow-Origin": "*" }), req("https://app.spineworkspace.com"), allowed);
    expect(wildcard.headers.get("Access-Control-Allow-Credentials")).toBeNull();

    const mismatch = ensureCredentialedCors(
      res({ "Access-Control-Allow-Origin": "https://app.spineworkspace.com" }),
      req("https://account-success.test.spineworkspace.com"),
      allowed
    );
    expect(mismatch.headers.get("Access-Control-Allow-Credentials")).toBeNull();

    const evil = "https://evil.example";
    const notAllowed = ensureCredentialedCors(res({ "Access-Control-Allow-Origin": evil }), req(evil), allowed);
    expect(notAllowed.headers.get("Access-Control-Allow-Credentials")).toBeNull();

    const noAcao = ensureCredentialedCors(res({}), req("https://app.spineworkspace.com"), allowed);
    expect(noAcao.headers.get("Access-Control-Allow-Credentials")).toBeNull();
  });
});

it("allows the expected-workspace selector for authorized frontend preflight without widening public forms", () => {
  const request = new Request("https://gateway.fixture/api/v1/cognitive/twin/ask", { method: "OPTIONS", headers: { Origin: allowed[0], "Access-Control-Request-Method": "POST", "Access-Control-Request-Headers": "authorization,content-type,x-expected-workspace-id" } });
  const response = corsPreflight(request, allowed, { credentials: true });
  expect(response.headers.get("Access-Control-Allow-Origin")).toBe(allowed[0]); expect(response.headers.get("Access-Control-Allow-Credentials")).toBe("true");
  expect(response.headers.get("Access-Control-Allow-Headers")?.toLowerCase().split(/,\s*/)).toContain("x-expected-workspace-id");
  const denied = corsPreflight(new Request(request.url, { method: "OPTIONS", headers: { Origin: "https://foreign.fixture" } }), allowed, { credentials: true }); expect(denied.headers.get("Access-Control-Allow-Origin")).toBeNull();
  const form = publicFormPreflight(new Request("https://gateway.fixture/api/v1/public/contact", { method: "OPTIONS", headers: { Origin: "https://marketing.fixture" } }), ["https://marketing.fixture"]);
  expect(form?.headers.get("Access-Control-Allow-Headers")).toBe("Content-Type"); expect(form?.headers.get("Access-Control-Allow-Credentials")).toBeNull();
});
