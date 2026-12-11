import { describe, expect, it } from "vitest";
import { getEnv, validateServerEnv } from "./index.js";

const validEnv = {
  FORTRESS_DATABASE_URL: "https://database.example.com",
  FORTRESS_DATABASE_AUTH_TOKEN: "fortress-token",
  SPINE_CACHE_DB: "spine-cache",
  AUTH_PROVIDER: "clerk",
  AUTH_PROVIDER_CLIENT_ID: "client-id",
  AUTH_PROVIDER_CLIENT_SECRET: "client-secret",
  ALLOWED_ORIGINS: "https://spineworkspace.com",
  PLATFORM_API_BASE_URL: "https://gateway.spineworkspace.com",
} as const;

describe("server environment validation", () => {
  it("makes a validated Fortress token available through the public config API", () => {
    validateServerEnv(validEnv);

    expect(getEnv("FORTRESS_DATABASE_AUTH_TOKEN")).toBe("fortress-token");
  });

  it("rejects a missing Fortress database token", () => {
    const { FORTRESS_DATABASE_AUTH_TOKEN: _omitted, ...missingToken } = validEnv;

    expect(() => validateServerEnv(missingToken)).toThrow(/FORTRESS_DATABASE_AUTH_TOKEN/);
  });
});
