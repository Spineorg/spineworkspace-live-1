import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";

import { parse } from "yaml";

import {
    resolveAllUrlRules,
    resolveFlags,
    type FlagSpec,
    type UrlRulesMap,
} from "./resolve-url-rules.ts";

export type PublicSitesEnvironment = {
  spine_innovtech: {
    public_url: string;
    canonical_url: string;
    legacy_redirect_hosts?: string[];
  };
  spine_workspace: {
    apex: string;
    app: string;
    auth: string;
    domain_root: string;
  };
};

export type PublicSitesDocument = {
  version: number;
  flags?: Record<string, FlagSpec>;
  environments: Record<string, PublicSitesEnvironment>;
  url_rules?: UrlRulesMap;
};

export type PublicSitesBindings = {
  activeEnv: string;
  // Output field names are intentionally kept as `spine_innovlabs_*` (Approach A):
  // they feed already-deployed emitted env var names (SPINE_INNOVLABS_SITE,
  // NEXT_PUBLIC_SPINE_INNOVLABS_SITE, *_CANONICAL_URL). Internal YAML keys and
  // the url_rule are renamed to innovtech; the wire-level env var names are
  // renamed later in a coordinated ops change (NAME-03, docs/TRACEABILITY.md).
  spine_innovlabs_site: string;
  spine_innovlabs_canonical_url: string;
  spine_workspace_apex: string;
  spine_workspace_app: string;
  spine_workspace_auth: string;
};

export function loadPublicSitesDocument(configRoot: string): PublicSitesDocument {
  const path = join(configRoot, "config", "public-sites.yaml");
  if (!existsSync(path)) {
    throw new Error(`Missing config/public-sites.yaml at ${configRoot}`);
  }
  const doc = parse(readFileSync(path, "utf8"));
  return doc as PublicSitesDocument;
}

export function resolvePublicSiteUrls(
  configRoot: string,
  activeEnv: string,
  env: NodeJS.ProcessEnv = process.env,
): PublicSitesBindings {
  const doc = loadPublicSitesDocument(configRoot);
  const flags = resolveFlags(doc.flags, env);
  const slice = doc.environments[activeEnv];
  if (!slice) {
    throw new Error(`public-sites.yaml: unknown environment "${activeEnv}"`);
  }

  const resolved = resolveAllUrlRules(
    doc.url_rules,
    doc,
    activeEnv,
    flags,
    "public-sites.yaml url_rules",
    doc.flags,
  );

  return {
    activeEnv,
    // Internal rule/key is spine_innovtech_* ; output field kept stable (Approach A).
    spine_innovlabs_site: resolved.spine_innovtech_site,
    spine_innovlabs_canonical_url: slice.spine_innovtech.canonical_url,
    spine_workspace_apex: resolved.spine_workspace_apex,
    spine_workspace_app: resolved.spine_workspace_app,
    spine_workspace_auth: resolved.spine_workspace_auth,
  };
}
