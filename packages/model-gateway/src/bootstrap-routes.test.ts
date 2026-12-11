import { it, expect } from "vitest";
import { getGovernedBootstrapRoutes } from "./bootstrap-routes";
it.each([0, 10, 50])("onboarding usage %s never creates model authorization", currentUsageCount => {
  expect(getGovernedBootstrapRoutes({ tenantId: "new-tenant", currentUsageCount, cloudflareAccountId: "configured-account" })).toEqual([]);
});
