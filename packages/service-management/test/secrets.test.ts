import { describe, expect, it } from "vitest";
import { providers } from "../../models.dev/src/catalog";
import { apiSecrets, getSecretStatus } from "../src/secrets";

const access = { token: "test-only-token", projectId: "project-1", environment: "prod" };

describe("Service Management API secrets", () => {
  it("declares the Cloudflare token and every provider key the models.dev catalog reads", () => {
    const names = apiSecrets.map((secret) => secret.name);
    expect(names).toContain("CLOUDFLARE_API_TOKEN");
    for (const provider of providers) if (provider.credentialEnv) expect(names).toContain(provider.credentialEnv);
    expect(new Set(names).size).toBe(names.length);
  });

  it("reports every secret as not checked, without a request, when Infisical is not configured", async () => {
    const status = await getSecretStatus({ ...access, token: null }, async () => { throw new Error("must_not_call"); });
    expect(status.schemaVersion).toBe("service-management.secrets.v1");
    expect(status.source).toBe("infisical");
    expect(status.connection).toBe("not_configured");
    expect(status.refs.every((ref) => ref.state === "not_checked")).toBe(true);
    expect(status.refs.find((ref) => ref.name === "CLOUDFLARE_API_TOKEN")?.usedBy).toBe("cloudflare");
  });

  it("reports which declared secrets exist, by name, and never a value", async () => {
    const status = await getSecretStatus(access, async (input) => {
      const name = new URL(String(input)).pathname.split("/").pop();
      return name === "CLOUDFLARE_API_TOKEN"
        ? new Response(JSON.stringify({ secret: { secretKey: name, secretValue: "must-not-surface" } }), { status: 200 })
        : new Response("{}", { status: 404 });
    });
    expect(status.connection).toBe("verified");
    expect(status.refs.find((ref) => ref.name === "CLOUDFLARE_API_TOKEN")?.state).toBe("present");
    expect(status.refs.find((ref) => ref.name === "OPENAI_API_KEY")?.state).toBe("missing");
    expect(JSON.stringify(status)).not.toContain("must-not-surface");
    expect(JSON.stringify(status)).not.toContain("test-only-token");
  });
});
