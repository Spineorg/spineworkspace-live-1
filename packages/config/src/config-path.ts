import type { PlatformConfigDocument } from "./platform-config.ts";

/** Dot-path getter on merged effective config (Mule-style property read after resolve). */
export function getConfigPath(
  config: PlatformConfigDocument,
  path: string,
): unknown {
  const segments = path.split(".").filter(Boolean);
  let current: unknown = config;
  for (const segment of segments) {
    if (current === null || typeof current !== "object" || Array.isArray(current)) {
      return undefined;
    }
    current = (current as Record<string, unknown>)[segment];
  }
  return current;
}

export function getConfigString(config: PlatformConfigDocument, path: string): string | undefined {
  const value = getConfigPath(config, path);
  return typeof value === "string" && value.length > 0 ? value : undefined;
}

export type RouteRule = {
  id?: string;
  match: string;
  gate?: string;
  handler: string;
  method?: string;
  path?: string;
  projection?: string;
};

/** First-match wins (Mule Choice router). `match` is a path prefix or glob-style `/api/**`. */
export function chooseRoute(pathname: string, rules: RouteRule[]): RouteRule | undefined {
  const path = pathname.split("?")[0] ?? pathname;
  for (const rule of rules) {
    const pattern = rule.match ?? rule.path;
    if (!pattern) continue;
    if (matchRoutePattern(path, pattern)) return rule;
  }
  return undefined;
}

function matchRoutePattern(path: string, pattern: string): boolean {
  if (pattern.endsWith("/**")) {
    const prefix = pattern.slice(0, -3);
    return path === prefix || path.startsWith(`${prefix}/`);
  }
  if (pattern.includes("{")) {
    const prefix = pattern.split("{")[0] ?? "";
    return prefix.length > 0 && path.startsWith(prefix);
  }
  return path === pattern;
}
