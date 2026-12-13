interface ApplicationAuthEnv {
  AUTH_ISSUER?: string;
  AUTH_AUDIENCE?: string;
  OAUTH_ISSUER?: string;
  OAUTH_RESOURCE?: string;
  ENVIRONMENT?: string;
}

/** App token issuance and verification share one trusted deployment contract. */
export function applicationAuthConfig(env: ApplicationAuthEnv): { issuer: string; audience: string } {
  const suffix = env.ENVIRONMENT === "test" ? "test.spineworkspace.com" : "spineworkspace.com";
  const canonicalMcp = /^https:\/\/mcp\.(?:test\.)?spineworkspace\.(?:com|local)$/.test(env.OAUTH_RESOURCE || "");
  return {
    issuer: env.AUTH_ISSUER || env.OAUTH_ISSUER || `https://auth.${suffix}`,
    audience: env.AUTH_AUDIENCE || (canonicalMcp
      ? env.OAUTH_RESOURCE!.replace("://mcp.", "://app.")
      : `https://app.${suffix}`),
  };
}
