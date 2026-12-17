import { readFileSync, readdirSync } from "node:fs";
import { rm } from "node:fs/promises";
import { createServer, type IncomingMessage, type Server } from "node:http";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { PGlite } from "@electric-sql/pglite";
import { chromium, type Browser, type Page } from "playwright";
import type { PreviewServer } from "vite";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { migrationStatements } from "@spineworkspace/service-management";
import { createApp } from "../../../services/service-management-api/src/index";
import type { Env } from "../../../services/service-management-api/src/env";
import { buildApp, openScreen, serveApp, watchErrors } from "./support";

const migration = readFileSync(fileURLToPath(new URL("../../../packages/service-management/migrations/0001_control_plane.sql", import.meta.url).href), "utf8");
const catalogMarker = "spine-fabric-multimodal-context.v1";

/** Serves a Worker's fetch handler from Node, the way the Workers runtime would call it. */
async function serveWorker(handler: { fetch: (request: Request, env: Env) => Response | Promise<Response> }, env: Env) {
  const read = (request: IncomingMessage) => new Promise<Buffer>((resolve) => {
    const chunks: Buffer[] = [];
    request.on("data", (chunk: Buffer) => chunks.push(chunk));
    request.on("end", () => resolve(Buffer.concat(chunks)));
  });
  const server: Server = createServer(async (request, response) => {
    const headers = new Headers();
    for (const [name, value] of Object.entries(request.headers)) if (typeof value === "string") headers.set(name, value);
    const body = request.method === "GET" || request.method === "HEAD" || request.method === "OPTIONS" ? undefined : await read(request);
    const answer = await handler.fetch(new Request(`http://127.0.0.1${request.url}`, { method: request.method, headers, body }), env);
    response.writeHead(answer.status, Object.fromEntries(answer.headers));
    response.end(Buffer.from(await answer.arrayBuffer()));
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", () => resolve()));
  const address = server.address();
  if (!address || typeof address === "string") throw new Error("address_missing");
  return { url: `http://127.0.0.1:${address.port}`, close: () => new Promise<void>((resolve) => server.close(() => resolve())) };
}

const infisical: Record<string, string> = { OPENAI_API_KEY: "test-only-openai" };

/** Infisical holds an OpenAI key and no Cloudflare token; everything on 127.0.0.1 (probes of the API itself) is real. */
const upstream: typeof fetch = async (input, init) => {
  const url = new URL(input instanceof Request ? input.url : String(input));
  if (url.hostname === "127.0.0.1") return fetch(input, init);
  if (url.hostname === "app.infisical.com") {
    const name = decodeURIComponent(url.pathname.split("/").pop() ?? "");
    if (!(name in infisical)) return new Response("{}", { status: 404 });
    return Response.json({ secret: { secretKey: name, ...(url.searchParams.get("viewSecretValue") === "true" ? { secretValue: infisical[name] } : {}) } });
  }
  return new Response("unexpected upstream", { status: 599 });
};

let db: PGlite;
let api: { url: string; close: () => Promise<void> } | null;
let outDir: string;
let previewOutDir: string;
let server: PreviewServer;
let url: string;
let browser: Browser;
const env: Env = { ENVIRONMENT: "development", UI_ORIGINS: "", INFISICAL_PROJECT_ID: "project-1", INFISICAL_ENVIRONMENT: "prod", INFISICAL_TOKEN: "test-only-infisical" };

beforeAll(async () => {
  db = new PGlite();
  for (const statement of migrationStatements(migration)) await db.exec(statement);
  const worker = createApp({ sql: () => ({ query: async (text, params) => (await db.query(text, params)).rows as never[] }), fetch: upstream, secretCacheMs: 0 });
  api = await serveWorker(worker, env);
  env.SERVICE_MANAGEMENT_SERVICE_MANAGEMENT_API_URL = api.url;
  outDir = await buildApp(api.url);
  previewOutDir = await buildApp(null);
  ({ server, url } = await serveApp(outDir));
  env.UI_ORIGINS = new URL(url).origin;
  browser = await chromium.launch();
});

afterAll(async () => {
  await browser?.close();
  await server?.close();
  await api?.close();
  await db?.close();
  for (const dir of [outDir, previewOutDir]) if (dir) await rm(dir, { recursive: true, force: true });
  delete process.env.OPENAI_API_KEY;
});

async function page(): Promise<{ page: Page; errors: string[] }> {
  const opened = await browser.newPage({ viewport: { width: 1440, height: 1000 } });
  return { page: opened, errors: watchErrors(opened) };
}

const bundle = (dir: string) => readdirSync(path.join(dir, "assets")).filter((file) => file.endsWith(".js")).map((file) => readFileSync(path.join(dir, "assets", file), "utf8")).join("\n");

describe("connected to the API", () => {
  it("ships no catalog code in the API build (the preview build has it)", () => {
    expect(bundle(previewOutDir)).toContain(catalogMarker);
    expect(bundle(outDir)).not.toContain(catalogMarker);
  });

  it("reports real table and secret checks but never promotes development identity", async () => {
    const { page: view, errors } = await page();
    await openScreen(view, url, "readiness");
    await view.getByText("Tables present").waitFor();
    expect(await view.locator(".release-checks").innerText()).toContain("Access verified");
    expect(await view.locator(".release-checks").innerText()).toContain("Development identity");
    await view.getByRole("button", { name: "Refresh checks" }).click();
    await view.getByText("Tables present").waitFor();
    expect(await view.locator("main").innerText()).not.toContain("Technical checks passed");
    expect(errors).toEqual([]);
    await view.close();
  });

  it("lists the services the API serves", async () => {
    const { page: view, errors } = await page();
    await openScreen(view, url, "services");
    const listed = await view.locator("[data-service-id]").evaluateAll((rows) => rows.map((row) => row.getAttribute("data-service-id")));
    const served = (await (await fetch(`${api!.url}/api/services`)).json()) as { services: { id: string }[] };
    expect(listed.sort()).toEqual(served.services.map((service) => service.id).sort());
    expect(errors).toEqual([]);
    await view.close();
  });

  it("probes every service and shows the API itself as healthy", async () => {
    const { page: view, errors } = await page();
    await openScreen(view, url, "observations");
    await view.getByRole("button", { name: "Probe all" }).click();
    await view.getByRole("cell", { name: "service-management-api" }).first().waitFor();
    const targets = view.locator("section.f-panel", { hasText: "Probe targets" });
    await expect(targets.locator("tr", { hasText: "service-management-api" }).locator(".service-status").first().textContent()).resolves.toBe("Healthy");
    await expect(targets.locator("tr", { hasText: "gateway" }).locator(".service-status").first().textContent()).resolves.toBe("Not probed");
    await expect(targets.locator("tr", { hasText: "database" }).locator(".service-status").first().textContent()).resolves.toBe("No HTTP probe");
    expect(errors).toEqual([]);
    await view.close();
  });

  it("shows Cloudflare as not configured when Infisical has no Cloudflare token", async () => {
    const { page: view, errors } = await page();
    await openScreen(view, url, "cloudflare");
    await view.getByText("Cloudflare isn't configured").waitFor();
    expect(errors).toEqual([]);
    await view.close();
  });

  it("shows each declared secret's state, and no value", async () => {
    const { page: view, errors } = await page();
    await openScreen(view, url, "secrets");
    await expect(view.locator("tr", { hasText: "OPENAI_API_KEY" }).locator(".service-status").textContent()).resolves.toBe("Present");
    await expect(view.locator("tr", { hasText: "CLOUDFLARE_API_TOKEN" }).locator(".service-status").textContent()).resolves.toBe("Missing");
    expect(await view.content()).not.toContain("test-only-openai");
    expect(errors).toEqual([]);
    await view.close();
  });

  it("saves a delegation without a runnable provider as unavailable, in Models and Executions", async () => {
    const { page: view, errors } = await page();
    await openScreen(view, url, "models");
    await view.getByLabel("Task").fill("Review the dependency map.");
    await view.getByRole("button", { name: "Delegate the task" }).click();
    await view.getByText("No model route").waitFor();
    await openScreen(view, url, "executions");
    const runs = view.locator("section.f-panel", { hasText: "Model runs" });
    await expect(runs.locator("tbody tr").first().textContent()).resolves.toContain("unavailable");
    expect(errors).toEqual([]);
    await view.close();
  });
});

describe("without sign-in", () => {
  it("shows the sign-in gate for saved runs instead of claiming there are none", async () => {
    env.ENVIRONMENT = "production";
    try {
      const { page: view } = await page();
      await openScreen(view, url, "models");
      await view.getByRole("tab", { name: "Run history" }).click();
      await view.getByText("Sign-in required").first().waitFor();
      expect(await view.getByText("No runs yet").count()).toBe(0);
      await view.close();
    } finally {
      env.ENVIRONMENT = "development";
    }
  });
});

describe("with the API stopped", () => {
  it.each(["overview", "services", "topology", "runners", "mcp-infra", "observations", "cloudflare", "models", "executions", "secrets"])("%s says the API is unavailable", async (route) => {
    if (api) { await api.close(); api = null; }
    const { page: view } = await page();
    await openScreen(view, url, route);
    await expect(view.locator(`main[data-screen="${route}"]`).getAttribute("data-state")).resolves.toBe("api_unavailable");
    await view.getByText("API unavailable").first().waitFor();
    await view.close();
  });
});
