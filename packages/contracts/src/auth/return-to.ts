/**
 * Marketing and lens doors pass `?return=` with absolute app URLs or same-origin paths.
 * Normalize before session exchange and client-side navigation.
 */

const DEFAULT_APP_ORIGINS = [
  "https://app.spineworkspace.com",
  "http://localhost:3000",
  "http://127.0.0.1:3000",
];

export function allowedAppOrigins(extra?: string | string[]): string[] {
  const fromEnv = [
    typeof process !== "undefined" ? process.env.WEB_APP_URL : undefined,
    typeof process !== "undefined" ? process.env.NEXT_PUBLIC_WEB_APP_URL : undefined,
  ].filter(Boolean) as string[];
  const more = extra ? (Array.isArray(extra) ? extra : [extra]) : [];
  return [...new Set([...fromEnv, ...more, ...DEFAULT_APP_ORIGINS].map((o) => o.replace(/\/+$/, "")))];
}

/** Accept relative paths or absolute URLs whose origin is an allowed app host. */
export function normalizeReturnTo(
  raw: string | null | undefined,
  allowedOrigins: string[] = allowedAppOrigins(),
): string | undefined {
  if (!raw?.trim()) return undefined;
  const value = raw.trim();
  if (value.startsWith("/") && !value.startsWith("//")) return value;
  try {
    const url = new URL(value);
    for (const origin of allowedOrigins) {
      if (url.origin === origin) {
        return `${url.pathname}${url.search}${url.hash}`;
      }
    }
  } catch {
    return undefined;
  }
  return undefined;
}

export function pickReturnFromSearchParams(
  params: URLSearchParams,
  allowedOrigins?: string[],
): string | undefined {
  for (const key of ["return", "returnTo", "next"]) {
    const normalized = normalizeReturnTo(params.get(key), allowedOrigins);
    if (normalized) return normalized;
  }
  return undefined;
}

export function safeReturnTo(
  raw: string | null | undefined,
  fallback = "/workspace",
  allowedOrigins?: string[],
): string {
  return normalizeReturnTo(raw, allowedOrigins) ?? fallback;
}
