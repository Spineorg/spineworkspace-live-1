import type { CatalogMatchResult, CatalogModel, CatalogModelMatch } from "./types";

/**
 * Host family → provider whose catalog entries are preferred when resolving a reported id.
 * Aggregator hosts (cursor, opencode) are deliberately absent: they resolve globally,
 * and ambiguity is reported rather than guessed.
 */
const HOST_FAMILY_PREFERRED_PROVIDER: Record<string, string> = {
  chatgpt: "openai",
  claude: "anthropic",
  gemini: "google",
  perplexity: "perplexity",
  grok: "xai",
  antigravity: "google",
};

const norm = (value: string) => value.trim().toLowerCase();

export type CatalogModelMatcher = (reportedModelId: string, hostFamily?: string) => CatalogMatchResult;

export function createModelMatcher(models: readonly CatalogModel[]): CatalogModelMatcher {
  const byCanonical = new Map<string, CatalogModel>();
  const byProviderAndId = new Map<string, CatalogModel>();
  const byBareId = new Map<string, CatalogModel[]>();
  const providers = new Set<string>();

  for (const model of models) {
    providers.add(norm(model.providerId));
    byCanonical.set(norm(model.canonicalId), model);
    for (const id of new Set([norm(model.modelId), norm(model.modelKey)])) {
      byProviderAndId.set(`${norm(model.providerId)}\u0000${id}`, model);
      const bucket = byBareId.get(id) ?? [];
      if (!bucket.includes(model)) bucket.push(model);
      byBareId.set(id, bucket);
    }
  }

  const toMatch = (model: CatalogModel, basis: CatalogModelMatch["basis"]): CatalogModelMatch => ({
    providerId: model.providerId,
    modelKey: model.modelKey,
    canonicalId: model.canonicalId,
    basis,
  });

  return (reportedModelId, hostFamily) => {
    const id = norm(reportedModelId);
    if (!id) return { state: "not_in_catalog" };

    const canonical = byCanonical.get(id);
    if (canonical) return { state: "matched", match: toMatch(canonical, "canonical_id") };

    const preferred = hostFamily ? HOST_FAMILY_PREFERRED_PROVIDER[norm(hostFamily)] : undefined;
    if (preferred) {
      const hit = byProviderAndId.get(`${preferred}\u0000${id}`);
      if (hit) return { state: "matched", match: toMatch(hit, "provider_and_id") };
    }

    const slash = id.indexOf("/");
    if (slash > 0) {
      const provider = id.slice(0, slash);
      if (providers.has(provider)) {
        const hit = byProviderAndId.get(`${provider}\u0000${id.slice(slash + 1)}`);
        if (hit) return { state: "matched", match: toMatch(hit, "provider_prefixed_id") };
      }
    }

    const bare = byBareId.get(id) ?? [];
    if (bare.length === 1) return { state: "matched", match: toMatch(bare[0], "bare_id_unique") };
    if (bare.length > 1) {
      return { state: "ambiguous", candidates: bare.map((m) => toMatch(m, "bare_id_unique")) };
    }
    return { state: "not_in_catalog" };
  };
}
