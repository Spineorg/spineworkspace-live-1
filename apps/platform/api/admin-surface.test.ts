import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";

const read = (path: string) => readFileSync(new URL(`../${path}`, import.meta.url), "utf8");

describe("recovered Admin surface", () => {
  it("uses existing Platform APIs and UI primitives instead of Next.js or phantom packages", () => {
    const page = read("src/admin/AdminOverviewPage.tsx");
    const view = read("src/admin/SurfaceView.tsx");
    expect(page).toContain("trpc.platform.serviceManagement.inventory.useQuery");
    expect(page).toContain("trpc.platform.environment.configuration.useQuery");
    expect(page).toContain("trpc.platform.architecture.decisions.useQuery");
    expect(view).toContain("../flow/ui");
    for (const forbidden of ["server-only", "next/", "@spineworkspace/design-system", "@spineworkspace/operator-auth", "@spineworkspace/app-shell"]) {
      expect(page).not.toContain(forbidden);
      expect(view).not.toContain(forbidden);
    }
  });

  it("registers and routes the Admin overview and all recovered navigation targets", () => {
    const app = read("src/App.tsx");
    const modules = read("src/flow/data.ts");
    const shell = read("src/flow/shell.tsx");
    const registry = read("src/admin/registry.ts");
    expect(app).toContain("case 'admin-overview': return <AdminOverviewPage />");
    expect(modules).toContain("module('admin-overview'");
    expect(shell).toContain("go('admin-overview')");
    for (const routeId of ["services", "estate", "incidents", "environment", "access", "architecture-decisions"]) {
      expect(registry).toContain(`routeId: \"${routeId}\"`);
      expect(modules).toContain(`module('${routeId}'`);
    }
  });
});
