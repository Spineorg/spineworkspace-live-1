import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
const repoRoot = new URL('../../..', import.meta.url).pathname;
const root = process.env.SPINE_MARKETPLACE_ROOT || resolve(repoRoot, '..', '..', 'spine-marketplace');
const out = resolve(repoRoot, 'apps/platform/contracts/marketplace-bindings');
const { createCatalogConsumer } = await import(join(root, 'lib/catalog-consumer.mjs'));
// Runtime gates come from the Platform's revision-pinned evaluator (also used by platform-router at runtime),
// so compile-time and runtime binding rules cannot drift. The marketplace supplies only the catalog.
const { profileOrder, runtimeRequirements } = await import(join(out, 'runtime-binding.mjs'));
const read = path => JSON.parse(readFileSync(join(root, path), "utf8"));
const external = read("marketplace/external/marketplace.json");
const internal = read("marketplace/internal/marketplace.json");
const profiles = profileOrder.map(profile => read(`marketplace/profiles/${profile}.json`));
const liveStatus = read("marketplace/live-status.json");
const revision = process.env.SPINE_MARKETPLACE_REVISION || (existsSync(join(root, '.git'))
  ? execFileSync("git", ["rev-parse", "HEAD"], { cwd: root, encoding: "utf8" }).trim()
  : JSON.parse(readFileSync(join(out, 'index.json'), 'utf8')).source.revision);
const catalog = createCatalogConsumer({
  external, internal,
  domainPacks: read("marketplace/internal/domain-packs.json"),
  skills: read("marketplace/internal/skills.json"),
  workflows: read("marketplace/internal/workflows.json"),
  profiles,
});
const liveById = new Map();
for (const shelf of external.shelves) for (const pkg of shelf.packages) liveById.set(pkg.id, pkg);
for (const pkg of internal.packages) liveById.set(pkg.id, pkg);
const digest = value => `sha256:${createHash("sha256").update(JSON.stringify(value)).digest("hex")}`;
const index = { version: "spine-profile-bindings.v1", plane: "compile_time", source: { revision, liveStatusEvaluatedAt: liveStatus.evaluatedAt }, profiles: [], note: "Deterministic discovery and runtime requirements. Installation and execution remain Platform decisions." };

for (const projection of profiles) {
  const profile = projection.profile;
  const packages = projection.packages.map(id => {
    const listing = catalog.resolve(id);
    if (!listing) throw new Error(`Unknown listing ${id}`);
    const evidence = liveById.get(id) ?? listing;
    return {
      id: listing.id, name: listing.name, market: listing.market, kind: listing.kind, category: listing.category,
      availability: listing.availability ?? "not_available_yet", routes: listing.routes ?? [],
      evidence: { level: evidence.evidenceLevel ?? 1, predicates: evidence.evidencePredicates ?? [], proofs: evidence.liveProofs ?? [], evaluatedAt: liveStatus.evaluatedAt },
      runtimeGate: runtimeRequirements(profile, listing.kind),
    };
  });
  const document = {
    version: "spine-profile-bindings.v1", plane: "compile_time", profile,
    source: { revision, profileDocument: `marketplace/profiles/${profile}.json`, liveStatus: "marketplace/live-status.json", evidenceEvaluatedAt: liveStatus.evaluatedAt },
    authority: { discoveryOnly: true, installationGranted: false, executionGranted: false, runtimeProfileRequired: true, oneAuthRequired: true, note: "This artifact binds discovery and requirements, not a tenant, installation, subject, or execution." },
    counts: {
      discoverable: packages.length,
      installableByCurrentEvidence: packages.filter(pkg => (liveById.get(pkg.id)?.installableFor ?? []).includes(profile)).length,
      byKind: projection.counts.byKind,
    },
    packages,
  };
  document.checksum = digest(document.packages);
  const path = join(out, `${profile}.json`);
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, JSON.stringify(document, null, 2) + "\n");
  index.profiles.push({ profile, document: `marketplace/bindings/${profile}.json`, discoverable: document.counts.discoverable, installableByCurrentEvidence: document.counts.installableByCurrentEvidence, checksum: document.checksum });
}
writeFileSync(join(out, "index.json"), JSON.stringify(index, null, 2) + "\n");
console.log(JSON.stringify({ revision, profiles: index.profiles }, null, 2));
