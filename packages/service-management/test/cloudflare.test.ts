import { describe, expect, it } from "vitest";
import type { RuntimePrincipal } from "../../../contracts/marketplace-bindings/runtime-binding.mjs";
import { correlateWorkers, executeCloudflareAction, getCloudflareInventory, listCloudflareResources, planCloudflareAction, verifyCloudflareConnection, type CloudflareConfig } from "../src/cloudflare";
import { getTopology } from "../src/topology";
import { memoryGovernedExecutionStore } from "./support/memory-stores";

const principal: RuntimePrincipal = { authenticated: true, profileVerified: true, profile: "development", tenantId: "tenant-test", workspaceId: "workspace-test", subjectType: "organization", subjectId: "tenant-test" };

function config(overrides: Partial<CloudflareConfig> = {}): CloudflareConfig {
  return { token: "test-only-token", accountId: "test-account", controlEnabled: false, apiBase: "https://api.cloudflare.com/client/v4", zoneId: null, ...overrides };
}

function apiFetch(handler: (url: URL, init?: RequestInit) => { result?: unknown; status?: number; success?: boolean }): typeof fetch {
  return async (input, init) => {
    const url = new URL(input instanceof Request ? input.url : String(input));
    const response = handler(url, init);
    return new Response(JSON.stringify({ success: response.success ?? (response.status === undefined || response.status < 400), result: response.result ?? null, result_info: { total_pages: 1 }, errors: response.success === false ? [{ code: 1000, message: "Invalid API Token" }] : [] }), {
      status: response.status ?? 200,
      headers: { "content-type": "application/json" },
    });
  };
}

const mustNotCall: typeof fetch = async () => { throw new Error("must_not_call"); };

describe("Cloudflare connection and inventory", () => {
  it("reports missing configuration without making a request", async () => {
    const result = await verifyCloudflareConnection(config({ token: null, accountId: null }), mustNotCall);
    expect(result.state).toBe("not_configured");
  });

  it("returns a not_configured inventory, without a request, when there is no token", async () => {
    const inventory = await getCloudflareInventory(config({ token: null }), principal, memoryGovernedExecutionStore(), mustNotCall);
    expect(inventory.state).toBe("not_configured");
    expect(inventory.connection.tokenState).toBe("not_configured");
    expect(inventory.groups).toEqual([]);
  });

  it("maps an invalid token to authentication_failed", async () => {
    const result = await verifyCloudflareConnection(config(), apiFetch(() => ({ status: 401, success: false })));
    expect(result.state).toBe("authentication_failed");
  });

  it("does not return inventory without a principal", async () => {
    const inventory = await getCloudflareInventory(config(), null, memoryGovernedExecutionStore(), apiFetch(() => ({ result: { status: "active" } })));
    expect(inventory.state).toBe("authorization_required");
    expect(inventory.groups).toEqual([]);
  });

  it("is verified when every listable group is read, even though some groups can only be declared", async () => {
    const inventory = await getCloudflareInventory(config(), principal, memoryGovernedExecutionStore(), apiFetch((url) => ({ result: url.pathname.endsWith("/tokens/verify") ? { status: "active" } : [] })));
    expect(inventory.groups.some((group) => group.state === "declared")).toBe(true);
    expect(inventory.state).toBe("verified");
  });

  it("is partly unavailable when a listable group fails", async () => {
    const inventory = await getCloudflareInventory(config(), principal, memoryGovernedExecutionStore(), apiFetch((url) => (url.pathname.includes("/r2/") ? { status: 403, success: false } : { result: url.pathname.endsWith("/tokens/verify") ? { status: "active" } : [] })));
    expect(inventory.groups.find((group) => group.kind === "r2")?.state).toBe("permission_denied");
    expect(inventory.state).toBe("unavailable");
  });

  it("lists real resource groups through the official API paths", async () => {
    const paths: string[] = [];
    const groups = await listCloudflareResources(config({ zoneId: "zone-one" }), apiFetch((url) => {
      paths.push(url.pathname);
      if (url.pathname.includes("/workers/scripts")) return { result: [{ id: "worker-one", name: "worker-one", usage_model: "standard" }] };
      if (url.pathname.includes("/pages/projects")) return { result: [{ name: "pages-one", production_branch: "main", latest_deployment: { latest_stage: { name: "success" } } }] };
      return { result: [] };
    }));
    expect(groups.find((group) => group.kind === "workers")?.resources[0].name).toBe("worker-one");
    expect(groups.find((group) => group.kind === "pages")?.resources[0].state).toBe("success");
    expect(paths).toContain("/client/v4/accounts/test-account/workers/scripts");
    expect(paths).toContain("/client/v4/accounts/test-account/pages/projects");
    expect(paths).toContain("/client/v4/accounts/test-account/containers/applications");
    expect(paths).toContain("/client/v4/accounts/test-account/k2/streams");
    expect(paths).toContain("/client/v4/accounts/test-account/access/ai-controls/mcp/portals");
    expect(paths).toContain("/client/v4/accounts/test-account/secrets_store/stores");
    expect(paths).toContain("/client/v4/zones/zone-one/email/routing/rules");
    expect(paths).toContain("/client/v4/zones/zone-one/stream/usage");
    expect(paths).toContain("/client/v4/zones/zone-one/available_plans");
    expect(paths).toContain("/client/v4/zones");
    expect(groups.find((group) => group.kind === "browser-rendering")?.reason).toBe("resource_id_required");
    expect(groups.find((group) => group.kind === "flagship")?.reason).toBe("not_api_resource");
    expect(groups.find((group) => group.kind === "analytics-engine")?.reason).toBe("query_required");
  });

  it("marks declared Workers as observed only when a script with their name is listed", () => {
    const nodes = correlateWorkers(getTopology(), ["spineworkspace-pipeline", "spine-service-management-api", "unrelated-script"]);
    expect(nodes.find((node) => node.id === "pipeline")?.deployment).toBe("observed");
    expect(nodes.find((node) => node.id === "hermes")?.deployment).toBe("not_observed");
    expect(nodes.find((node) => node.id === "platform")?.deployment).toBeUndefined();
    expect(nodes.find((node) => node.id === "workflow")?.deployment).toBe("not_observed");
    expect(nodes.find((node) => node.id === "spineworkspace-spine")?.deployment).toBe("not_observed");
  });
});

describe("Cloudflare governed actions", () => {
  it("freezes and reconciles a Worker subdomain change with independent readback", async () => {
    const store = memoryGovernedExecutionStore();
    let enabled = false;
    const fetchImpl = apiFetch((url, init) => {
      if (url.pathname.endsWith("/subdomain") && init?.method === "POST") {
        enabled = true;
        return { result: { enabled: true } };
      }
      if (url.pathname.endsWith("/subdomain")) return { result: { enabled } };
      return { result: { status: "active" } };
    });
    const prepared = await planCloudflareAction(config({ controlEnabled: true }), principal, { operation: "cloudflare.worker.subdomain.set", scriptName: "worker-one", enabled: true }, store, fetchImpl);
    expect(prepared.state).toBe("approval_required");
    expect(prepared.plan?.state).toBe("proposal");
    expect(prepared.dispatched).toBe(false);
    const result = await executeCloudflareAction(config({ controlEnabled: true }), principal, prepared.plan!.planHash, "Enable the documented preview hostname", store, fetchImpl);
    expect(result.state).toBe("reconciled");
    expect(result.receipt.stage).toBe("reconciled");
    expect(result.receipt.canonicalVersion).toBeNull();
    expect(JSON.stringify(result)).not.toContain("test-only-token");
  });

  it("stores a new binding as not observed and records matched only after an independent readback matches", async () => {
    const store = memoryGovernedExecutionStore();
    let enabled = false;
    const fetchImpl = apiFetch((url, init) => {
      if (url.pathname.endsWith("/subdomain") && init?.method === "POST") { enabled = true; return { result: { enabled: true } }; }
      if (url.pathname.endsWith("/subdomain")) return { result: { enabled } };
      return { result: { status: "active" } };
    });
    const prepared = await planCloudflareAction(config({ controlEnabled: true }), principal, { operation: "cloudflare.worker.subdomain.set", scriptName: "worker-one", enabled: true }, store, fetchImpl);
    const binding = () => store.getBinding("tenant-test", "workspace-test", prepared.plan!.bindingId);
    expect((await binding())?.readbackState).toBe("not_observed");
    const result = await executeCloudflareAction(config({ controlEnabled: true }), principal, prepared.plan!.planHash, "Enable the documented preview hostname", store, fetchImpl);
    expect(result.readback).toBe("matched");
    expect((await binding())?.readbackState).toBe("matched");
  });

  it("records an observed mismatch and leaves the binding unobserved without a readback", async () => {
    const mismatchStore = memoryGovernedExecutionStore();
    const mismatchFetch = apiFetch((url, init) => {
      if (url.pathname.endsWith("/retry") && init?.method === "POST") return { result: { id: "deployment-new" } };
      if (url.pathname.endsWith("/deployments/deployment-new")) return { result: { id: "deployment-new", latest_stage: { status: "failure" } } };
      if (url.pathname.endsWith("/deployments/deployment-old")) return { result: { id: "deployment-old" } };
      return { result: { status: "active" } };
    });
    const retry = await planCloudflareAction(config({ controlEnabled: true }), principal, { operation: "cloudflare.pages.deployment.retry", projectName: "pages-one", deploymentId: "deployment-old" }, mismatchStore, mismatchFetch);
    expect((await executeCloudflareAction(config({ controlEnabled: true }), principal, retry.plan!.planHash, "Retry the reviewed deployment", mismatchStore, mismatchFetch)).readback).toBe("mismatch");
    expect((await mismatchStore.getBinding("tenant-test", "workspace-test", retry.plan!.bindingId))?.readbackState).toBe("mismatch");

    for (const failure of ["execution", "readback"] as const) {
      const store = memoryGovernedExecutionStore();
      let posted = false;
      const fetchImpl = apiFetch((url, init) => {
        if (url.pathname.endsWith("/subdomain") && init?.method === "POST") { posted = true; return failure === "execution" ? { status: 403, success: false } : { result: { enabled: true } }; }
        if (url.pathname.endsWith("/subdomain")) return posted ? { status: 500, success: false } : { result: { enabled: false } };
        return { result: { status: "active" } };
      });
      const prepared = await planCloudflareAction(config({ controlEnabled: true }), principal, { operation: "cloudflare.worker.subdomain.set", scriptName: "worker-one", enabled: true }, store, fetchImpl);
      const result = await executeCloudflareAction(config({ controlEnabled: true }), principal, prepared.plan!.planHash, "Attempt the reviewed change", store, fetchImpl);
      expect(result.readback).toBe("not_observed");
      expect((await store.getBinding("tenant-test", "workspace-test", prepared.plan!.bindingId))?.readbackState).toBe("not_observed");
    }
  });

  it("does not create a plan for a no-op Worker setting", async () => {
    const result = await planCloudflareAction(config({ controlEnabled: true }), principal, { operation: "cloudflare.worker.subdomain.set", scriptName: "worker-one", enabled: true }, memoryGovernedExecutionStore(), apiFetch((url) => ({ result: url.pathname.endsWith("/subdomain") ? { enabled: true } : { status: "active" } })));
    expect(result.state).toBe("no_change_required");
    expect(result.plan).toBeUndefined();
  });

  it("requires an explicit control opt-in before any mutation", async () => {
    await expect(planCloudflareAction(config({ controlEnabled: false }), principal, { operation: "cloudflare.worker.subdomain.set", scriptName: "worker-one", enabled: true }, memoryGovernedExecutionStore(), apiFetch(() => ({ result: { status: "active" } })))).rejects.toThrow("cloudflare_control_disabled");
  });

  it("reconciles a Pages deployment retry using the returned deployment identity", async () => {
    const store = memoryGovernedExecutionStore();
    const fetchImpl = apiFetch((url, init) => {
      if (url.pathname.endsWith("/retry") && init?.method === "POST") return { result: { id: "deployment-new", latest_stage: { name: "queued" } } };
      if (url.pathname.endsWith("/deployments/deployment-new")) return { result: { id: "deployment-new", latest_stage: { name: "queued" } } };
      if (url.pathname.endsWith("/deployments/deployment-old")) return { result: { id: "deployment-old" } };
      return { result: { status: "active" } };
    });
    const prepared = await planCloudflareAction(config({ controlEnabled: true }), principal, { operation: "cloudflare.pages.deployment.retry", projectName: "pages-one", deploymentId: "deployment-old" }, store, fetchImpl);
    const result = await executeCloudflareAction(config({ controlEnabled: true }), principal, prepared.plan!.planHash, "Retry the reviewed Pages deployment", store, fetchImpl);
    expect(result.state).toBe("reconciled");
    expect(result.receipt.independentReadback).toMatchObject({ id: "deployment-new" });
  });

  it("records execution failure without claiming reconciliation", async () => {
    const store = memoryGovernedExecutionStore();
    const fetchImpl = apiFetch((url, init) => {
      if (init?.method === "POST") return { status: 403, success: false };
      if (url.pathname.endsWith("/subdomain")) return { result: { enabled: false } };
      return { result: { status: "active" } };
    });
    const prepared = await planCloudflareAction(config({ controlEnabled: true }), principal, { operation: "cloudflare.worker.subdomain.set", scriptName: "worker-one", enabled: true }, store, fetchImpl);
    const result = await executeCloudflareAction(config({ controlEnabled: true }), principal, prepared.plan!.planHash, "Attempt the reviewed change", store, fetchImpl);
    expect(result.state).toBe("execution_failed");
    expect(result.receipt.stage).toBe("execution_failed");
    expect(result.readback).toBe("not_observed");
  });
});

describe("governed action safety (review fixes)", () => {
  const control = () => config({ controlEnabled: true });
  const subdomain = { operation: "cloudflare.worker.subdomain.set" as const, scriptName: "worker-one", enabled: true };

  function workerApi() {
    let enabled = false;
    let posts = 0;
    const fetchImpl = apiFetch((url, init) => {
      if (url.pathname.endsWith("/subdomain") && init?.method === "POST") { posts += 1; enabled = true; return { result: { enabled: true } }; }
      if (url.pathname.endsWith("/subdomain")) return { result: { enabled } };
      return { result: { status: "active" } };
    });
    return { fetchImpl, posts: () => posts };
  }

  it("gives two plans for the same change different, unguessable hashes", async () => {
    const store = memoryGovernedExecutionStore();
    const { fetchImpl } = workerApi();
    const first = await planCloudflareAction(control(), principal, subdomain, store, fetchImpl);
    const second = await planCloudflareAction(control(), principal, subdomain, store, fetchImpl);
    expect(first.plan!.planHash).not.toBe(second.plan!.planHash);
  });

  it("sends a plan to Cloudflare at most once, even when executed twice at the same time", async () => {
    const store = memoryGovernedExecutionStore();
    const { fetchImpl, posts } = workerApi();
    const prepared = await planCloudflareAction(control(), principal, subdomain, store, fetchImpl);
    const results = await Promise.allSettled([
      executeCloudflareAction(control(), principal, prepared.plan!.planHash, "First approval", store, fetchImpl),
      executeCloudflareAction(control(), principal, prepared.plan!.planHash, "Second approval", store, fetchImpl),
    ]);
    expect(posts()).toBe(1);
    expect(results.filter((result) => result.status === "fulfilled")).toHaveLength(1);
    expect((await store.getPlan(prepared.plan!.planHash))?.auditReason).toBe("First approval");
    const again = await executeCloudflareAction(control(), principal, prepared.plan!.planHash, "Third approval", store, fetchImpl);
    expect(again.state).toBe("reconciled");
    expect(posts()).toBe(1);
  });

  it("does not reconcile a Pages retry whose receipt or readback lacks the new deployment", async () => {
    for (const [receipt, readback] of [[{}, { id: "deployment-old" }], [{ id: "deployment-new" }, { note: "anything" }], [{ id: "deployment-new" }, { id: "deployment-new", latest_stage: { status: "failure" } }]] as const) {
      const store = memoryGovernedExecutionStore();
      const fetchImpl = apiFetch((url, init) => {
        if (url.pathname.endsWith("/retry") && init?.method === "POST") return { result: receipt };
        if (url.pathname.endsWith("/deployments/deployment-new")) return { result: readback };
        if (url.pathname.endsWith("/deployments/deployment-old")) return { result: { id: "deployment-old" } };
        return { result: { status: "active" } };
      });
      const prepared = await planCloudflareAction(control(), principal, { operation: "cloudflare.pages.deployment.retry", projectName: "pages-one", deploymentId: "deployment-old" }, store, fetchImpl);
      const result = await executeCloudflareAction(control(), principal, prepared.plan!.planHash, "Retry the reviewed deployment", store, fetchImpl);
      expect(result.state).toBe("readback_failed");
    }
  });

  it("keeps the provider receipt and reports readback_failed when the readback fails after a successful change", async () => {
    const store = memoryGovernedExecutionStore();
    let posted = false;
    const fetchImpl = apiFetch((url, init) => {
      if (url.pathname.endsWith("/subdomain") && init?.method === "POST") { posted = true; return { result: { enabled: true } }; }
      if (url.pathname.endsWith("/subdomain")) return posted ? { status: 500, success: false } : { result: { enabled: false } };
      return { result: { status: "active" } };
    });
    const prepared = await planCloudflareAction(control(), principal, subdomain, store, fetchImpl);
    const result = await executeCloudflareAction(control(), principal, prepared.plan!.planHash, "Enable the reviewed hostname", store, fetchImpl);
    expect(result.state).toBe("readback_failed");
    expect(result.readback).toBe("not_observed");
    expect(result.receipt.providerReceipt).toEqual({ enabled: true });
  });

  it.each([
    { operation: "cloudflare.worker.subdomain.set" as const, scriptName: "..", enabled: true },
    { operation: "cloudflare.worker.subdomain.set" as const, scriptName: "Worker One", enabled: true },
    { operation: "cloudflare.pages.deployment.retry" as const, projectName: "..", deploymentId: "deployment-old" },
    { operation: "cloudflare.pages.deployment.rollback" as const, projectName: "pages-one", deploymentId: "../x" },
  ])("refuses a name that is not a valid Cloudflare name: %o", async (input) => {
    await expect(planCloudflareAction(control(), principal, input, memoryGovernedExecutionStore(), mustNotCall)).rejects.toThrow("invalid_cloudflare_action");
  });
});

