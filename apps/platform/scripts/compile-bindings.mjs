import { createHash } from "node:crypto";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { bindingContract, profileOrder, runtimeRequirements } from "../contracts/marketplace-bindings/runtime-binding.mjs";

const repoRoot = fileURLToPath(new URL('../../..', import.meta.url));
const out = resolve(repoRoot, 'apps/platform/contracts/marketplace-bindings');
const digestBytes = value => `sha256:${createHash("sha256").update(value).digest("hex")}`;
const digest = value => digestBytes(JSON.stringify(value));
const snapshotFiles = ['index.json', ...profileOrder.map(profile => `${profile}.json`), 'runtime-binding.mjs'];

// Check the reviewed snapshot without fetching or claiming to regenerate its catalog.
export function checkBindings({ directory = out, expectedRevision = process.env.SPINE_MARKETPLACE_REVISION } = {}) {
  const read = filename => JSON.parse(readFileSync(join(directory, filename), 'utf8'));
  const lock = read('snapshot-lock.json');
  assert.equal(lock.version, 'spine-binding-snapshot-lock.v1');
  assert.match(lock.catalogRevision, /^[a-f0-9]{40}$/);
  if (expectedRevision) assert.equal(lock.catalogRevision, expectedRevision, 'Requested catalog revision differs from the reviewed snapshot');
  assert.deepEqual(Object.keys(lock.files).sort(), [...snapshotFiles].sort(), 'Snapshot lock must cover every binding input');
  for (const filename of snapshotFiles) {
    assert.equal(digestBytes(readFileSync(join(directory, filename))), lock.files[filename], `Pinned snapshot drift: ${filename}`);
  }
  const index = read('index.json');
  assert.equal(index.version, bindingContract);
  assert.equal(index.plane, 'compile_time');
  assert.equal(index.source.revision, lock.catalogRevision);
  assert.deepEqual(index.profiles.map(entry => entry.profile), profileOrder);
  for (const entry of index.profiles) {
    const profile = entry.profile;
    const document = read(`${profile}.json`);
    assert.equal(entry.document, `marketplace/bindings/${profile}.json`);
    assert.equal(document.version, bindingContract);
    assert.equal(document.plane, 'compile_time');
    assert.equal(document.profile, profile);
    assert.equal(document.source.revision, lock.catalogRevision);
    assert.equal(document.source.profileDocument, `marketplace/profiles/${profile}.json`);
    assert.equal(document.source.liveStatus, 'marketplace/live-status.json');
    assert.equal(document.source.evidenceEvaluatedAt, index.source.liveStatusEvaluatedAt);
    for (const key of ['discoveryOnly', 'runtimeProfileRequired', 'oneAuthRequired']) assert.equal(document.authority[key], true, `${profile}: ${key} must remain required`);
    for (const key of ['installationGranted', 'executionGranted']) assert.equal(document.authority[key], false, `${profile}: ${key} must remain false`);
    assert.equal(document.checksum, digest(document.packages), `${profile}: package checksum mismatch`);
    assert.equal(entry.checksum, document.checksum, `${profile}: index checksum mismatch`);
    assert.equal(document.counts.discoverable, document.packages.length);
    assert.equal(entry.discoverable, document.packages.length);
    assert.equal(entry.installableByCurrentEvidence, document.counts.installableByCurrentEvidence);
    assert(Number.isInteger(entry.installableByCurrentEvidence) && entry.installableByCurrentEvidence >= 0 && entry.installableByCurrentEvidence <= document.packages.length);
    const ids = new Set();
    const byKind = {};
    for (const listing of document.packages) {
      assert(typeof listing.id === 'string' && listing.id.length > 0 && !ids.has(listing.id), `${profile}: invalid or duplicate listing`);
      ids.add(listing.id);
      byKind[listing.kind] = (byKind[listing.kind] ?? 0) + 1;
      assert.deepEqual(listing.runtimeGate, runtimeRequirements(profile, listing.kind), `${profile}/${listing.id}: runtime gate drift`);
      assert.equal(listing.evidence.evaluatedAt, index.source.liveStatusEvaluatedAt);
    }
    assert.deepEqual(document.counts.byKind, byKind, `${profile}: kind counts mismatch`);
  }
  return { state: 'snapshot_verified', revision: lock.catalogRevision, profiles: index.profiles, catalogRegenerated: false, providerReadback: 'not_observed' };
}

export async function compileBindings() {
  const configuredRoot = process.env.SPINE_MARKETPLACE_ROOT;
  assert(configuredRoot, 'Catalog regeneration requires an explicitly authorized SPINE_MARKETPLACE_ROOT checkout; use --check to verify the committed snapshot');
  const root = resolve(configuredRoot);
  const lock = JSON.parse(readFileSync(join(out, 'snapshot-lock.json'), 'utf8'));
  const revision = process.env.SPINE_MARKETPLACE_REVISION || lock.catalogRevision;
  assert.match(revision, /^[a-f0-9]{40}$/, 'Catalog regeneration requires a full commit SHA');
  assert.equal(execFileSync('git', ['rev-parse', '--show-toplevel'], { cwd: root, encoding: 'utf8' }).trim(), root, 'SPINE_MARKETPLACE_ROOT must be a catalog checkout root');
  assert.equal(execFileSync('git', ['rev-parse', 'HEAD'], { cwd: root, encoding: 'utf8' }).trim(), revision, 'Catalog checkout does not match the requested revision');
  assert.equal(execFileSync('git', ['status', '--porcelain', '--untracked-files=all'], { cwd: root, encoding: 'utf8' }).trim(), '', 'Catalog checkout must be clean for reproducible regeneration');
  const { createCatalogConsumer } = await import(pathToFileURL(join(root, 'lib/catalog-consumer.mjs')).href);
  const read = path => JSON.parse(readFileSync(join(root, path), "utf8"));
  const external = read("marketplace/external/marketplace.json");
  const internal = read("marketplace/internal/marketplace.json");
  const profiles = profileOrder.map(profile => read(`marketplace/profiles/${profile}.json`));
  const liveStatus = read("marketplace/live-status.json");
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
  const index = { version: "spine-profile-bindings.v1", plane: "compile_time", source: { revision, liveStatusEvaluatedAt: liveStatus.evaluatedAt }, profiles: [], note: "Deterministic discovery and runtime requirements. Installation and execution remain Platform decisions." };
  const documents = [];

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
    documents.push({ path, content: JSON.stringify(document, null, 2) + "\n" });
    index.profiles.push({ profile, document: `marketplace/bindings/${profile}.json`, discoverable: document.counts.discoverable, installableByCurrentEvidence: document.counts.installableByCurrentEvidence, checksum: document.checksum });
  }
  documents.push({ path: join(out, 'index.json'), content: JSON.stringify(index, null, 2) + '\n' });
  for (const document of documents) {
    mkdirSync(dirname(document.path), { recursive: true });
    writeFileSync(document.path, document.content);
  }
  return { state: 'catalog_regenerated', revision, profiles: index.profiles, snapshotLockUpdated: false, providerReadback: 'not_observed' };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2);
  assert(args.length === 0 || (args.length === 1 && ['--check', '--compile'].includes(args[0])), 'Usage: compile-bindings.mjs --check | --compile');
  console.log(JSON.stringify(args[0] === '--check' ? checkBindings() : await compileBindings(), null, 2));
}
