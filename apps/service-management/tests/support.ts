import { spawnSync } from "node:child_process";
import { mkdtemp } from "node:fs/promises";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import type { Page } from "playwright";
import { preview, type PreviewServer } from "vite";

export const appRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

/** Builds the app the way a deployment does (a separate `vite build` in production mode) into a fresh directory. */
export async function buildApp(apiUrl: string | null): Promise<string> {
  const outDir = await mkdtemp(path.join(tmpdir(), "service-management-app-"));
  const vite = path.join(path.dirname(createRequire(import.meta.url).resolve("vite/package.json")), "bin", "vite.js");
  const env: NodeJS.ProcessEnv = { ...process.env, NODE_ENV: "production" };
  delete env.VITE_SERVICE_MANAGEMENT_API_URL;
  if (apiUrl) env.VITE_SERVICE_MANAGEMENT_API_URL = apiUrl;
  const result = spawnSync(process.execPath, [vite, "build", "--outDir", outDir, "--emptyOutDir", "--logLevel", "error"], { cwd: appRoot, env, encoding: "utf8" });
  if (result.status !== 0) throw new Error(`vite build failed:\n${result.stdout}\n${result.stderr}`);
  return outDir;
}

export async function serveApp(outDir: string): Promise<{ server: PreviewServer; url: string }> {
  const server = await preview({ root: appRoot, logLevel: "error", build: { outDir }, preview: { host: "127.0.0.1", port: 4310, strictPort: false } });
  const url = server.resolvedUrls?.local[0];
  if (!url) throw new Error("preview server has no local URL");
  return { server, url };
}

/** Collects console errors and uncaught page errors for the page's lifetime. */
export function watchErrors(page: Page): string[] {
  const errors: string[] = [];
  page.on("console", (message) => { if (message.type() === "error") errors.push(message.text()); });
  page.on("pageerror", (error) => errors.push(error.message));
  return errors;
}

/** Opens a screen and waits until it has left the loading state. */
export async function openScreen(page: Page, url: string, route: string): Promise<void> {
  await page.goto(`${url}#/${route}`);
  await page.locator(`main[data-screen="${route}"]:not([data-state="loading"])`).waitFor();
}

export async function horizontalOverflow(page: Page): Promise<number> {
  return page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
}
