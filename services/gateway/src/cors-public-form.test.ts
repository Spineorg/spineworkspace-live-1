/**
 * Route-scoped public-form CORS — unit tests for cors-policy.ts helpers.
 *
 * These prove the narrow, credential-less grant for the marketing website on
 * the two PUBLIC form routes, and prove that near-miss origins never match.
 * The end-to-end wiring (which routes get it, app origins unchanged) is proven
 * by the integration tests in gateway.test.ts.
 */
import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { URL } from "node:url";
import {
  PUBLIC_FORM_PATHS,
  isPublicFormPath,
  parseAllowedOrigins,
  resolvePublicFormOrigin,
  applyPublicFormCors,
  publicFormPreflight,
} from "./cors-policy";

const WEBSITE_ORIGINS = parseAllowedOrigins(
  "https://spineworkspace.com,https://www.spineworkspace.com"
);

function reqWithOrigin(origin: string | null, method = "POST"): Request {
  const headers: Record<string, string> = {};
  if (origin !== null) headers["Origin"] = origin;
  return new Request("https://gateway.spineworkspace.com/api/v1/public/contact", {
    method,
    headers,
  });
}

describe("public-form path scoping", () => {
  it("recognises exactly the two public form paths", () => {
    expect(PUBLIC_FORM_PATHS).toEqual([
      "/api/v1/public/contact",
      "/api/v1/public/newsletter",
    ]);
    expect(isPublicFormPath("/api/v1/public/contact")).toBe(true);
    expect(isPublicFormPath("/api/v1/public/newsletter")).toBe(true);
  });

  it("does not recognise other public or support paths", () => {
    expect(isPublicFormPath("/api/v1/public/contact/extra")).toBe(false);
    expect(isPublicFormPath("/api/v1/support/tickets")).toBe(false);
    expect(isPublicFormPath("/api/v1/connector/list")).toBe(false);
  });
});

describe("resolvePublicFormOrigin — exact match only", () => {
  it("matches an exact website origin", () => {
    expect(resolvePublicFormOrigin(reqWithOrigin("https://spineworkspace.com"), WEBSITE_ORIGINS)).toBe(
      "https://spineworkspace.com"
    );
    expect(
      resolvePublicFormOrigin(reqWithOrigin("https://www.spineworkspace.com"), WEBSITE_ORIGINS)
    ).toBe("https://www.spineworkspace.com");
  });

  it.each([
    ["http scheme", "http://spineworkspace.com"],
    ["prefix lookalike", "https://evil-spineworkspace.com"],
    ["suffix lookalike", "https://spineworkspace.com.evil.com"],
    ["app origin (not a form origin)", "https://app.spineworkspace.com"],
    ["unknown origin", "https://example.com"],
  ])("rejects near-miss / foreign origin: %s", (_label, origin) => {
    expect(resolvePublicFormOrigin(reqWithOrigin(origin), WEBSITE_ORIGINS)).toBe("");
  });

  it("rejects a missing Origin header", () => {
    expect(resolvePublicFormOrigin(reqWithOrigin(null), WEBSITE_ORIGINS)).toBe("");
  });
});

describe("applyPublicFormCors — credential-less grant", () => {
  it("sets ACAO + Vary and NO credentials for a website origin", () => {
    const res = applyPublicFormCors(new Response("{}"), reqWithOrigin("https://spineworkspace.com"), WEBSITE_ORIGINS);
    expect(res.headers.get("Access-Control-Allow-Origin")).toBe("https://spineworkspace.com");
    expect(res.headers.get("Vary")).toBe("Origin");
    expect(res.headers.get("Access-Control-Allow-Credentials")).toBeNull();
  });

  it("is a no-op for a non-matching origin", () => {
    const res = applyPublicFormCors(new Response("{}"), reqWithOrigin("https://evil.com"), WEBSITE_ORIGINS);
    expect(res.headers.get("Access-Control-Allow-Origin")).toBeNull();
    expect(res.headers.get("Access-Control-Allow-Credentials")).toBeNull();
  });
});

describe("publicFormPreflight — OPTIONS for the form routes", () => {
  it("returns a credential-less preflight for a website origin", () => {
    const res = publicFormPreflight(reqWithOrigin("https://spineworkspace.com", "OPTIONS"), WEBSITE_ORIGINS);
    expect(res).not.toBeNull();
    expect(res!.status).toBe(204);
    expect(res!.headers.get("Access-Control-Allow-Origin")).toBe("https://spineworkspace.com");
    expect(res!.headers.get("Vary")).toBe("Origin");
    expect(res!.headers.get("Access-Control-Allow-Methods")).toBe("POST, OPTIONS");
    expect(res!.headers.get("Access-Control-Allow-Headers")).toBe("Content-Type");
    expect(res!.headers.get("Access-Control-Max-Age")).toBeTruthy();
    expect(res!.headers.get("Access-Control-Allow-Credentials")).toBeNull();
  });

  it("returns null for a non-matching origin (caller falls through)", () => {
    expect(publicFormPreflight(reqWithOrigin("https://evil.com", "OPTIONS"), WEBSITE_ORIGINS)).toBeNull();
    expect(publicFormPreflight(reqWithOrigin(null, "OPTIONS"), WEBSITE_ORIGINS)).toBeNull();
  });

  it("does not advertise Authorization or GET/PUT/DELETE", () => {
    const res = publicFormPreflight(reqWithOrigin("https://www.spineworkspace.com", "OPTIONS"), WEBSITE_ORIGINS);
    expect(res!.headers.get("Access-Control-Allow-Headers")).not.toContain("Authorization");
    expect(res!.headers.get("Access-Control-Allow-Methods")).not.toContain("GET");
    expect(res!.headers.get("Access-Control-Allow-Methods")).not.toContain("DELETE");
  });
});

it("keeps configured TEST marketing form access separate from credentialed app access", () => {
  const config = readFileSync(new URL("../wrangler.toml", import.meta.url), "utf8");
  const testVars = config.split("[env.test.vars]")[1].split(/\n\[/)[0];
  const read = (key: string) => parseAllowedOrigins(testVars.match(new RegExp(`^${key} = "([^"\\n]*)"`, "m"))?.[1] || "");
  const appOrigins = read("ALLOWED_ORIGINS"), formOrigins = read("PUBLIC_FORM_ORIGINS");
  const marketing = "https://marketing-site.test.spineworkspace.com";
  expect(appOrigins).toContain("https://app.test.spineworkspace.com");
  expect(appOrigins).not.toContain(marketing);
  expect(formOrigins).toContain(marketing);
  const preflight = publicFormPreflight(reqWithOrigin(marketing, "OPTIONS"), formOrigins);
  expect(preflight?.status).toBe(204);
  expect(preflight?.headers.get("Access-Control-Allow-Credentials")).toBeNull();
});

// Solution doors now host design-partner and waitlist forms. Keep their grant
// exact and public-form-only; do not grant app APIs or credentialed requests.
it("allows all production marketing doors to submit public forms without credentials", () => {
  const config = readFileSync(new URL("../wrangler.toml", import.meta.url), "utf8");
  const vars = config.split("[env.production.vars]")[1]?.split(/\n\[/)[0] ?? config.split("[env.prod.vars]")[1].split(/\n\[/)[0];
  const read = (key: string) => parseAllowedOrigins(vars.match(new RegExp(`^${key} = "([^"\\n]*)"`, "m"))?.[1] || "");
  const origins = read("PUBLIC_FORM_ORIGINS"), apps = read("ALLOWED_ORIGINS");
  const hosts = ["account-success", "technical-account-success", "sales", "revops", "marketing", "content", "service", "support", "productengineering", "finance", "humanresources", "legal", "founderops", "businessops", "personal", "ops"];
  for (const host of hosts) {
    const origin = `https://${host}.spineworkspace.com`;
    expect(apps).not.toContain(origin);
    const response = publicFormPreflight(reqWithOrigin(origin, "OPTIONS"), origins);
    expect(response?.status).toBe(204);
    expect(response?.headers.get("Access-Control-Allow-Origin")).toBe(origin);
    expect(response?.headers.get("Access-Control-Allow-Credentials")).toBeNull();
    expect(response?.headers.get("Access-Control-Allow-Headers")).toBe("Content-Type");
    expect(publicFormPreflight(reqWithOrigin(`${origin}.evil.example`, "OPTIONS"), origins)).toBeNull();
  }
  expect(origins).toHaveLength(18);
});
