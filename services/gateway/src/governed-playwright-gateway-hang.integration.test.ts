/**
 * Long-lived governed gateway for Playwright (PLAYWRIGHT_GOVERNED=1).
 * Run: GOVERNED_PLAYWRIGHT_HANG=1 pnpm --filter @spineworkspace/gateway exec vitest run src/governed-playwright-gateway-hang.integration.test.ts
 */

import { beforeAll, describe, it, vi } from "vitest";
import gateway from "./index";

vi.mock("./lib/nango-client", () => ({
  createNangoClient: vi.fn(() => ({ proxy: vi.fn() })),
}));

vi.mock("./spine-postgres", () => ({
  createCanonicalSpineWriter: (hyperdrive: unknown) => {
    if (!hyperdrive) return null;
    return async () => ({
      id: "uuid-mock",
      canonicalId: "mock",
      version: 1,
      deduplicated: false,
    });
  },
}));

import {
  GOVERNED_PLAYWRIGHT_GATEWAY_PORT,
  GOVERNED_TEST_RSA_JWK,
  buildGovernedChainServices,
  buildGovernedGatewayEnv,
  mintGovernedGatewayJwt,
  startGovernedGatewayHttpServer,
  writeGovernedE2eJwt,
} from "./test/governed-workbench-harness";
import { createGovernedPlaywrightLedger } from "./test/governed-playwright-ledger";

const hang = process.env.GOVERNED_PLAYWRIGHT_HANG === "1";

describe.skipIf(!hang)("Governed Playwright gateway hang server", () => {
  beforeAll(async () => {
    process.env.OAUTH_PRIVATE_KEY = JSON.stringify(GOVERNED_TEST_RSA_JWK);
    const jwt = await mintGovernedGatewayJwt();
    writeGovernedE2eJwt(jwt);

    const { db } = createGovernedPlaywrightLedger();
    const { govern, hermes } = buildGovernedChainServices();
    const env = buildGovernedGatewayEnv(db, govern, hermes, {
      delete: vi.fn(async () => {}),
    });
    await startGovernedGatewayHttpServer(env, gateway.fetch.bind(gateway), {
      port: GOVERNED_PLAYWRIGHT_GATEWAY_PORT,
      health: true,
    });
  });

  it("listens until the process is stopped", async () => {
    await new Promise<void>(() => {});
  }, 86_400_000);
});
