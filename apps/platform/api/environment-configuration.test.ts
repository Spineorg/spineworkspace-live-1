import { afterEach, describe, expect, it } from "vitest";
import { existsSync } from "node:fs";
import { spawn } from "node:child_process";
import { getEnvironmentConfiguration, observePlatformLiveness, observePlatformReadiness } from "./services/environment-configuration";

const environmentKeys = ["NODE_ENV", "REPLIT_DEPLOYMENT", "DATABASE_URL", "DEV_DATABASE_URL", "ONE_AUTH_JWKS_URL", "ONE_AUTH_ISSUER", "ONE_AUTH_AUDIENCE", "GATEWAY_HEALTH_URL"];
const original = Object.fromEntries(environmentKeys.map(key => [key, process.env[key]]));

afterEach(() => {
  for (const key of environmentKeys) {
    const value = original[key];
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
});

describe("environment and deployment bindings", () => {
  it("binds each runtime profile to frontend, deployment, persistence, preview, health, and headless contracts", () => {
    const registry = getEnvironmentConfiguration();
    expect(registry.version).toBe("spine-environment-bindings.v1");
    expect(Object.keys(registry.profiles)).toEqual(["development", "customer_zero", "external"]);
    expect(registry.frontendTools.map(tool => tool.id)).toEqual(["vercel", "v0", "lovable", "mintlify", "figma-make", "replit", "custom"]);
    for (const profile of Object.values(registry.profiles)) {
      expect(profile.frontend.operationsApplication).toBe("apps/platform");
      expect(profile.headless.trpc).toBe("/api/trpc");
      expect(profile.health.liveness).toBe("/api/health");
      expect(profile.health.readiness).toBe("/api/health/ready");
      expect(profile.deployment.allowedTargets.length).toBeGreaterThan(0);
    }
    expect(registry.secrets).toBe("not_included");
  });

  it("treats Customer Zero as the first tenant, not a separate application", () => {
    const customerZero = getEnvironmentConfiguration("customer_zero").profiles.customer_zero;
    expect(customerZero.tenancy.mode).toBe("first_tenant");
    expect(customerZero.tenancy.separateApplication).toBe(false);
    expect(customerZero.tenancy.tenantId).toBe("tenant-customer-zero");
    expect(customerZero.tenancy.workspaceId).toBe("workspace-customer-zero");
    expect(customerZero.tenancy.embeddedSurface).toBe("#/platform/customer-zero");
    expect(customerZero.preview.enabled).toBe(false);
    expect(existsSync(new URL("../../../apps/customer-zero", import.meta.url)).valueOf()).toBe(false);
  });

  it("allows a development process to run while reporting missing optional configuration", async () => {
    delete process.env.NODE_ENV;
    delete process.env.REPLIT_DEPLOYMENT;
    for (const key of ["DATABASE_URL", "DEV_DATABASE_URL", "ONE_AUTH_JWKS_URL", "ONE_AUTH_ISSUER", "ONE_AUTH_AUDIENCE", "GATEWAY_HEALTH_URL"]) delete process.env[key];
    expect(observePlatformLiveness()).toMatchObject({ service: "platform", status: "healthy", ready: true, evidence: "process_observation" });
    const readiness = await observePlatformReadiness();
    expect(readiness.ready).toBe(true);
    expect(readiness.status).toBe("ready");
    expect(readiness.evidence).toBe("configuration_observation");
    expect(readiness.checks).toEqual(expect.arrayContaining([
      expect.objectContaining({ id: "persistence", state: "not_configured", detail: "Development persistence is not configured" }),
      expect.objectContaining({ id: "identity", state: "not_configured", detail: "Development One Auth is not configured" }),
    ]));
  });

  it("fails production readiness without required persistence and identity configuration", async () => {
    process.env.NODE_ENV = "production";
    delete process.env.DATABASE_URL;
    delete process.env.DEV_DATABASE_URL;
    delete process.env.ONE_AUTH_JWKS_URL;
    delete process.env.ONE_AUTH_ISSUER;
    delete process.env.ONE_AUTH_AUDIENCE;
    const readiness = await observePlatformReadiness();
    expect(readiness.ready).toBe(false);
    expect(readiness.status).toBe("configuration_required");
    expect(readiness.checks.map(check => check.id)).toEqual(["process", "persistence", "identity", "gateway"]);
    expect(JSON.stringify(readiness)).not.toContain("mysql://");
  });

  it("reports an unreachable configured gateway without exposing raw provider errors", async () => {
    process.env.GATEWAY_HEALTH_URL = "http://127.0.0.1:1";
    const readiness = await observePlatformReadiness();
    expect(readiness.ready).toBe(false);
    expect(readiness.checks.find(check => check.id === "gateway")?.state).toBe("unavailable");
    expect(JSON.stringify(readiness)).not.toContain("127.0.0.1");
  });

  it("rejects credential-bearing gateway health URLs", async () => {
    process.env.GATEWAY_HEALTH_URL = "https://user:secret@example.com/health";
    const readiness = await observePlatformReadiness();
    expect(readiness.ready).toBe(false);
    expect(readiness.checks.find(check => check.id === "gateway")?.state).toBe("configuration_invalid");
    expect(JSON.stringify(readiness)).not.toContain("secret");
  });

  it("boots production without a database and reports configuration-required instead of crashing", async () => {
    const cwd = new URL("../../../", import.meta.url).pathname;
    const child = spawn(process.execPath, ["--import", "tsx", "apps/platform/api/boot.ts"], {
      cwd,
      env: { ...process.env, NODE_ENV: "production", PORT: "3106", DATABASE_URL: "", DEV_DATABASE_URL: "", ONE_AUTH_JWKS_URL: "", ONE_AUTH_ISSUER: "", ONE_AUTH_AUDIENCE: "", REPLIT_DEPLOYMENT: "0" },
      stdio: ["ignore", "pipe", "pipe"],
    });
    let output = "";
    child.stdout.on("data", chunk => { output += String(chunk).slice(-4000); });
    child.stderr.on("data", chunk => { output += String(chunk).slice(-4000); });
    try {
      let healthy = false;
      for (let attempt = 0; attempt < 50; attempt += 1) {
        try {
          const response = await fetch("http://127.0.0.1:3106/api/health");
          if (response.ok) { healthy = true; break; }
        } catch { /* production listener is starting */ }
        await new Promise(resolve => setTimeout(resolve, 200));
      }
      expect(healthy, output).toBe(true);
      const readiness = await fetch("http://127.0.0.1:3106/api/health/ready");
      expect(readiness.status).toBe(503);
      expect(await readiness.json()).toMatchObject({ service: "platform", status: "configuration_required", ready: false });
    } finally {
      child.kill("SIGTERM");
    }
  }, 20_000);

  it("serves real liveness and readiness endpoints without exposing configuration secrets", async () => {
    process.env.NODE_ENV = "test";
    const { default: app } = await import("./boot");
    const liveness = await app.request("/api/health");
    expect(liveness.status).toBe(200);
    expect(await liveness.json()).toMatchObject({ service: "platform", status: "healthy", ready: true, evidence: "process_observation" });
    const readiness = await app.request("/api/health/ready");
    expect(readiness.status).toBe(503);
    const body = await readiness.json() as { checks: unknown[] };
    expect(body).toMatchObject({ service: "platform", status: "configuration_required", ready: false, evidence: "configuration_observation" });
    expect(body.checks).toEqual(expect.arrayContaining([
      expect.objectContaining({ id: "current_membership", state: "configuration_required" }),
      expect.objectContaining({ id: "human_approval", state: "configuration_required" }),
      expect.objectContaining({ id: "knowledge_delivery", state: "configuration_required" }),
    ]));
  }, 15_000);
});
