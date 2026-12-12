import { describe, expect, it } from "vitest";
import { forwardedProtocol, isVercelDeploymentHostname } from "./vercel-entry";
import { parseEntryHostname } from "./entry-hosts";

describe("deployment-owned preview hosts", () => {
  const env = { VERCEL: "1", VERCEL_URL: "spine-build-123.vercel.app", VERCEL_BRANCH_URL: "spine-git-feature.vercel.app" };
  it("accepts only configured platform hosts while leaving shared production grammar unchanged", () => {
    expect(isVercelDeploymentHostname(env.VERCEL_URL, env)).toBe(true);
    expect(isVercelDeploymentHostname(env.VERCEL_BRANCH_URL, env)).toBe(true);
    expect(parseEntryHostname(env.VERCEL_URL).kind).toBe("invalid");
    for (const host of ["other.vercel.app", "spine-build-123.vercel.app.attacker.example", "attacker.example", "https://spine-build-123.vercel.app", "spine-build-123.vercel.app/path"]) {
      expect(isVercelDeploymentHostname(host, env)).toBe(false);
    }
  });
  it("accepts the Vercel Sandbox preview host for development builds only", () => {
    const sandbox = "sb-6mnidpwqarsa.vercel.run";
    expect(isVercelDeploymentHostname(sandbox, { SPINE_VERCEL_SERVICES: "1", NODE_ENV: "development" })).toBe(true);
    expect(isVercelDeploymentHostname(sandbox, { SPINE_VERCEL_SERVICES: "1", NODE_ENV: "production" })).toBe(false);
    expect(isVercelDeploymentHostname(sandbox, { NODE_ENV: "development" })).toBe(false);
    for (const host of ["vercel.run", "sb-x.vercel.run.attacker.example", "a.b.vercel.run", "sb-x.vercel.app"]) {
      expect(isVercelDeploymentHostname(host, { SPINE_VERCEL_SERVICES: "1", NODE_ENV: "development" })).toBe(false);
    }
  });
  it("refuses a forwarded protocol chain unless the caller opts into the client-most hop", () => {
    expect(forwardedProtocol("https")).toBe("https");
    expect(forwardedProtocol("https,http")).toBeNull();
    expect(forwardedProtocol("https,http", { allowChain: true })).toBe("https");
    expect(forwardedProtocol(" HTTP , https", { allowChain: true })).toBe("http");
    for (const value of [null, undefined, "", "ws", "javascript:", ",https", "https:"]) {
      expect(forwardedProtocol(value, { allowChain: true })).toBeNull();
    }
  });
  it("requires Vercel runtime or the explicit local flag and rejects wildcard configuration", () => {
    expect(isVercelDeploymentHostname(env.VERCEL_URL, { VERCEL_URL: env.VERCEL_URL })).toBe(false);
    expect(isVercelDeploymentHostname(env.VERCEL_URL, { SPINE_VERCEL_SERVICES: "1", VERCEL_URL: env.VERCEL_URL })).toBe(true);
    expect(isVercelDeploymentHostname("other.vercel.app", { VERCEL: "1", VERCEL_URL: "*.vercel.app" })).toBe(false);
  });
});
