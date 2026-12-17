// Source-provider contract for the Dev MCP runner.
//
// Bitbucket is canonical: repository discovery, source inspection, commits,
// pull requests and Pipelines. GitHub is the mirror and public distribution
// channel: it may open pull requests against distribution repositories and read
// build status, but it is not the authority for this repository's source.
//
// Every provider takes an injected fetch so the adapters are testable without
// network access and without credentials.

export const PROVIDER_ROLES = ["canonical", "mirror"];

export class SourceProviderError extends Error {
  constructor(code, message, { status = 0, retryable = false } = {}) {
    super(message);
    this.name = "SourceProviderError";
    this.code = code;
    this.status = status;
    this.retryable = retryable;
  }
}

/** Strip anything that looks like a credential before a message leaves the runner. */
export function sanitize(text) {
  return String(text ?? "")
    .replace(/Bearer\s+[A-Za-z0-9._~+/=-]+/gu, "Bearer [redacted]")
    .replace(
      /\b(sk-[A-Za-z0-9]{8,}|gh[pousr]_[A-Za-z0-9]{8,}|ATBB[A-Za-z0-9]{12,})\b/gu,
      "[redacted]"
    )
    .slice(0, 2_000);
}

export function requireToken(config, key, holder) {
  const token = config?.[key];
  if (typeof token !== "string" || token.trim() === "") {
    throw new SourceProviderError("missing_credential", `${holder} requires ${key}`, {
      retryable: false,
    });
  }
  return token;
}

/** Bitbucket and GitHub both page with a `next` link; follow it, bounded. */
export async function collectPages(
  fetchImpl,
  url,
  { headers, maxPages = 20, code = "http_error" } = {}
) {
  const items = [];
  let next = url;
  let pages = 0;
  while (next && pages < maxPages) {
    const response = await fetchImpl(next, { headers });
    if (!response.ok) {
      throw new SourceProviderError(code, `GET ${next} failed`, {
        status: response.status,
        retryable: response.status >= 500 || response.status === 429,
      });
    }
    const text = await response.text();
    const body = text ? JSON.parse(text) : null;
    if (Array.isArray(body)) {
      items.push(...body);
      next = null;
    } else {
      items.push(...(body.values ?? []));
      next = body.next ?? null;
    }
    pages += 1;
  }
  if (next) throw new SourceProviderError("pagination_limit", `Stopped after ${maxPages} pages`);
  return items;
}

export function assertProvider(provider, { name, role }) {
  for (const method of ["openPullRequest", "listPipelines", "getPipeline", "triggerPipeline"]) {
    if (typeof provider?.[method] !== "function") {
      throw new SourceProviderError("invalid_provider", `${name} is missing ${method}`);
    }
  }
  if (!PROVIDER_ROLES.includes(role)) {
    throw new SourceProviderError("invalid_role", `Provider ${name} has an unknown role: ${role}`);
  }
  return provider;
}
