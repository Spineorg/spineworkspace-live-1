import { configuredOrigins } from "./cors";

/** A frontend origin selects an audience, never a tenant or a permission. */
export function configuredProjectionAudience(
  origin: string | null,
  env: { ALLOWED_ORIGINS?: string; ENVIRONMENT?: string },
): { hostname: string } | null {
  // Server callers without an application origin retain the canonical Gateway
  // audience. An explicitly malformed/empty origin must not fall back to it.
  if (origin === null) return { hostname: "gateway.spineworkspace.com" };
  try {
    const url = new URL(origin);
    if (url.origin !== origin || url.username || url.password) return null;
    const local = ["development", "dev", "local", "test"].includes(env.ENVIRONMENT ?? "") &&
      ["localhost", "127.0.0.1"].includes(url.hostname);
    if (url.protocol !== "https:" && !(local && url.protocol === "http:")) return null;
    if (!configuredOrigins(env.ALLOWED_ORIGINS).has(origin)) return null;
    return { hostname: url.hostname };
  } catch {
    return null;
  }
}
