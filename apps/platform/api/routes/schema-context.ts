import { Hono } from "hono";
import { bodyLimit } from "hono/body-limit";
import { handleOnboardingSchema, type OnboardingSchemaDeps } from "../../../../services/gateway/src/onboarding-schema";
import { handleDataQualityGateway, type PipelineReadbackDeps } from "../../../../services/gateway/src/data-quality";
import { handlePipelineConsoleGateway } from "../../../../services/gateway/src/pipeline-console";
import { resolveCurrentAuthority, type CurrentMembershipResolver } from "../services/current-authority";

export type SchemaContextOptions = {
  schema?: OnboardingSchemaDeps;
  pipeline?: PipelineReadbackDeps;
};

export function createSchemaContextRoutes(options?: SchemaContextOptions, membership?: CurrentMembershipResolver) {
  const routes = new Hono();
  const noStore = { "Cache-Control": "private, no-store" };

  routes.post("/onboarding/schema", bodyLimit({ maxSize: 4096, onError: c => c.json({ error: "body_too_large" }, 413, noStore) }));
  routes.on(["GET", "POST"], "/onboarding/schema", async c => {
    const bootstrap = c.req.method === "POST";
    const authority = await resolveCurrentAuthority(c.req.raw, membership, undefined, bootstrap);
    if (!authority.ok) return c.json({ error: authority.code }, authority.status, noStore);
    if (bootstrap && !authority.context.roles.some(role => ["owner", "admin", "role:founder"].includes(role))) {
      return c.json({ error: "schema_bootstrap_forbidden" }, 403, noStore);
    }
    return handleOnboardingSchema(c.req.raw, {
      tenantId: authority.context.tenantId,
      actorId: authority.context.actorId,
    }, options?.schema ?? {});
  });
  routes.all("/onboarding/schema", c => c.json({ error: "method_not_allowed" }, 405, noStore));

  routes.on("GET", ["/data-quality", "/pipeline-console", "/pipeline-console/*"], async c => {
    const authority = await resolveCurrentAuthority(c.req.raw, membership, "work:read", true);
    if (!authority.ok) return c.json({ error: authority.code }, authority.status, noStore);
    const handler = c.req.path === "/api/v1/data-quality" ? handleDataQualityGateway : handlePipelineConsoleGateway;
    return handler(c.req.raw, {
      tenantId: authority.context.tenantId,
      workspaceId: authority.context.workspaceId,
      principalId: authority.context.actorId,
      membershipRole: authority.context.roles[0],
    }, options?.pipeline ?? {});
  });
  routes.all("/data-quality", c => c.json({ error: "method_not_allowed" }, 405, noStore));
  routes.on(["POST", "PUT", "PATCH", "DELETE"], ["/pipeline-console", "/pipeline-console/*"], c =>
    c.json({ error: "method_not_allowed" }, 405, noStore));
  return routes;
}
