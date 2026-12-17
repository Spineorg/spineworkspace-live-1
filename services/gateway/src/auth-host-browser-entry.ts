/**
 * Browser entry on the authorization host.
 *
 * auth.<base> is the OAuth issuer: discovery, JWKS and /oauth/* are served
 * before this point. It has no sign-in page of its own, so a person following
 * an old sign-in link would otherwise get a bare 404. Send them to the
 * Workbench sign-in or sign-up for the same deployment instead.
 *
 * The target host is computed from a fixed allowlist of SpineWorkspace bases,
 * never from user input, and only a same-origin relative `next` path is
 * forwarded. Anything that does not match keeps the existing 404.
 */
const BROWSER_ENTRY_PATHS: Readonly<Record<string, "/login" | "/signup">> = {
  "/": "/login",
  "/login": "/login",
  "/signin": "/login",
  "/sign-in": "/login",
  "/signup": "/signup",
  "/sign-up": "/signup",
};

const AUTH_HOST = /^auth\.((?:test\.)?spineworkspace\.(?:com|local))$/;

function safeRelativeNext(value: string | null): string | null {
  if (!value || !value.startsWith("/")) return null;
  // Reject protocol-relative and backslash forms that browsers treat as another origin.
  if (value.startsWith("//") || value.startsWith("/\\")) return null;
  return value;
}

export function resolveAuthHostBrowserRedirect(url: URL, method: string): string | null {
  if (method !== "GET" && method !== "HEAD") return null;
  const pathKey = url.pathname.length > 1 ? url.pathname.replace(/\/+$/, "") : "/";
  const entry = BROWSER_ENTRY_PATHS[pathKey];
  if (!entry) return null;
  const match = AUTH_HOST.exec(url.hostname);
  if (!match) return null;
  const base = match[1];
  const protocol = base.endsWith(".local") ? url.protocol : "https:";
  const target = new URL(`${protocol}//app.${base}${entry}`);
  const next = safeRelativeNext(url.searchParams.get("next"));
  if (next) target.searchParams.set("next", next);
  return target.toString();
}
