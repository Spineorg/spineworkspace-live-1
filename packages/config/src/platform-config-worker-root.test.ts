import { describe, expect, it } from "vitest";
import { existsSync } from "node:fs";
import { join, resolve } from "node:path";

import { findPlatformConfigRoot } from "./platform-config.ts";

describe("platform-config worker-safe root resolution", () => {
  it("imports without top-level import.meta.url failure (regression: CF error 10021)", async () => {
    const mod = await import("./platform-config.ts");
    expect(typeof mod.findPlatformConfigRoot).toBe("function");
  });

  it("findPlatformConfigRoot walks from cwd to config/base.yaml", () => {
    const root = findPlatformConfigRoot();
    expect(existsSync(join(root, "config", "base.yaml"))).toBe(true);
  });

  it("findPlatformConfigRoot walks up from a nested package directory", () => {
    const nested = resolve(process.cwd(), "packages", "config");
    const root = findPlatformConfigRoot(nested);
    expect(existsSync(join(root, "config", "base.yaml"))).toBe(true);
  });
});
