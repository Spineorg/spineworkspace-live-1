import { afterEach, beforeEach, expect, it } from "vitest";
import { routePersonalHubSpotCompany, PERSONAL_HUBSPOT_GRANTS } from "./personal-hubspot-company";
import { personalActivationFixture, personalFixtureGrant, personalFixtureScope } from "./test/personal-activation-fixture";

let fixture: ReturnType<typeof personalActivationFixture>;
beforeEach(() => { fixture = personalActivationFixture(); });
afterEach(() => fixture.raw.close());
const read = (actor = personalFixtureScope, expectedWorkspace: string | null = actor.workspaceId) => routePersonalHubSpotCompany(
  new Request(`https://gateway.test${PERSONAL_HUBSPOT_GRANTS}/${personalFixtureGrant}/status`, { headers: expectedWorkspace === null ? {} : { "x-expected-workspace-id": expectedWorkspace } }),
  { DB: fixture.db, HUBSPOT_PERSONAL_CONNECTION_ENVIRONMENT: "development" }, actor, "owner", "fixture-only"
);

it.each([null, "workspace-other"])("requires the reviewed workspace selector (%s)", async expected => {
  expect((await read(personalFixtureScope, expected)).status).toBe(409);
});

it("independently reads active and revoked company authority by its exact identity", async () => {
  expect(await (await read()).json()).toMatchObject({ grant: { grantId: personalFixtureGrant, state: "active", revokedAt: null } });
  fixture.raw.prepare("UPDATE personal_hubspot_company_grants SET revoked_at = ? WHERE id = ?").run("2026-11-10T12:00:00Z", personalFixtureGrant);
  // A half-written revocation cannot appear confirmed.
  expect(await (await read()).json()).toMatchObject({ grant: { state: "inactive" } });
  fixture.raw.exec("UPDATE tenant_connections SET authorization_status='revoked',status='revoked'");
  expect(await (await read()).json()).toMatchObject({ grant: { grantId: personalFixtureGrant, state: "revoked", revokedAt: "2026-11-10T12:00:00Z" } });
});

it.each(["tenant", "workspace", "actor", "membership", "disabledTenant"])("refuses status after %s authority changes", async (change) => {
  const actor = { ...personalFixtureScope };
  if (change === "tenant") actor.tenantId = "other";
  if (change === "workspace") actor.workspaceId = "other";
  if (change === "actor") actor.actorId = "other";
  if (change === "membership") fixture.raw.exec("UPDATE tenant_users SET status='revoked'");
  if (change === "disabledTenant") fixture.raw.exec("UPDATE tenants SET status='disabled'");
  expect((await read(actor)).status).toBe(404);
});

it("never presents an obsolete or disabled intent as active company access", async () => {
  fixture.raw.exec("UPDATE managed_connection_intents SET version=2");
  expect(await (await read()).json()).toMatchObject({ grant: { state: "inactive" } });
  fixture.raw.exec("UPDATE managed_connection_intents SET version=1,enabled=0");
  expect(await (await read()).json()).toMatchObject({ grant: { state: "inactive" } });
});
