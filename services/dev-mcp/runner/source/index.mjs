// Provider resolution: Bitbucket is canonical, GitHub is the mirror.
//
// The runner asks for a provider by name; the default is Bitbucket, because a
// repository without an explicit source provider is a canonical repository.
import { assertProvider, SourceProviderError } from "./types.mjs";
import { createBitbucketProvider } from "./bitbucket.mjs";
import { createGithubProvider } from "./github.mjs";

export const SOURCE_PROVIDERS = {
  bitbucket: { role: "canonical", create: createBitbucketProvider },
  github: { role: "mirror", create: createGithubProvider },
};

export function resolveSourceProvider({
  name = "bitbucket",
  config = {},
  fetchImpl = globalThis.fetch,
} = {}) {
  const entry = SOURCE_PROVIDERS[name];
  if (!entry) {
    throw new SourceProviderError("unknown_provider", `Unknown source provider: ${name}`);
  }
  return assertProvider(entry.create({ config, fetchImpl }), { name, role: entry.role });
}

/** A delivery action must never be routed to a mirror. */
export function requireCanonical(provider) {
  if (provider.role !== "canonical") {
    throw new SourceProviderError(
      "not_canonical",
      `${provider.name} is a ${provider.role}; delivery actions belong to the canonical provider`
    );
  }
  return provider;
}
