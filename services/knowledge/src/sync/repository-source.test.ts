import { execFileSync } from "node:child_process";
import { mkdtemp, mkdir, writeFile, rm, symlink } from "node:fs/promises";
import { join, dirname } from "node:path";
import { tmpdir } from "node:os";
import { afterEach, describe, expect, it } from "vitest";
import { createRepositorySource, createSyntheticRepositorySource, type RepositorySourceConfig, type RepositoryApprovalBinding } from "../../../../tools/knowledge/repository-source.mjs";
import { JsonFixtureKnowledgeStore } from "../../../../tools/fixtures/knowledge-json-store.mjs";
import { knowledgeSnapshotSchema } from "./contracts";
import { applySyncPage, getResumePosition, reconcileLateEvents, ingestVerifiedKnowledgeEvents, ingestVerifiedSyntheticEvents } from "./service";

const directories: string[] = [];
const fixtureIdentity = { kind: "synthetic_local_git" as const, repository: "fixture/knowledge", origin: "https://fixtures.example.test/knowledge.git" };
const source = { tenantId: "tenant-a", workspaceId: "workspace-a", sourceId: "repo-notes" };
const access = { scope: "organization" as const, ownerActorId: "owner-a", allowedActorIds: ["reader-a"] };
const scope = { tenantId: source.tenantId, workspaceId: source.workspaceId, actorId: "reader-a" };
function git(path: string, ...args: string[]) {
  return execFileSync("git", ["-C", path, ...args], { encoding: "utf8", timeout: 5000, env: { ...process.env, GIT_CONFIG_NOSYSTEM: "1", GIT_CONFIG_GLOBAL: "/dev/null", GIT_TERMINAL_PROMPT: "0" }, stdio: ["ignore", "pipe", "pipe"] }).trim();
}
async function fixture() {
  const path = await mkdtemp(join(tmpdir(), "knowledge-repo-fixture-")); directories.push(path);
  git(path, "init", "--initial-branch=main");
  git(path, "config", "user.name", "Synthetic knowledge fixture");
  git(path, "config", "user.email", "fixture@example.invalid");
  git(path, "remote", "add", "origin", fixtureIdentity.origin);
  return { path, storePath: join(path, "fixture-store.json"),
    async commit(file: string, content: string | Uint8Array) {
      await mkdir(dirname(join(path, file)), { recursive: true });
      await writeFile(join(path, file), content);
      git(path, "add", "--", file);
      git(path, "-c", "commit.gpgSign=false", "commit", "-m", "Synthetic source fixture");
      return git(path, "rev-parse", "HEAD");
    },
  };
}
function config(path: string, sha: string, extra: Partial<RepositorySourceConfig> = {}) {
  return { repositoryPath: path, ref: sha, expectedHeadSha: sha, source, allowedPaths: ["docs/note.md"], access, category: "knowledge" as const, ...extra, fixtureIdentity };
}
const metadata = (adapter: Awaited<ReturnType<typeof createSyntheticRepositorySource>>) => ({ sourceFingerprint: adapter.manifest.configFingerprint, sourceHistory: { headSha: adapter.manifest.headSha, commits: adapter.manifest.commits } });
afterEach(async () => { await Promise.all(directories.splice(0).map(path => rm(path, { recursive: true, force: true }))); });

describe("local repository knowledge source", () => {
  it("reads pinned Git objects rather than dirty worktree files, with pending approval by default", async () => {
    const f = await fixture(), sha = await f.commit("docs/note.md", "# Committed document\nVerified Git bytes.\n");
    await writeFile(join(f.path, "docs/note.md"), "# Untrusted worktree\nDo not ingest me.\n");
    const adapter = await createSyntheticRepositorySource(config(f.path, sha));
    const page = await adapter.readPage({ fromPosition: 0 });
    expect(page.events).toHaveLength(1);
    expect(page.events[0].record).toMatchObject({ title: "Committed document", text: "# Committed document\nVerified Git bytes.\n", approval: "pending", revision: 1000 });
    expect(adapter.manifest).toMatchObject({ headSha: sha, totalPositions: 1, mode: "synthetic_local_git", coverage: { firstParentOnly: true, exactPathsOnly: true, renameIdentityPreserved: false, remoteFetch: false } });
    expect(adapter.manifest.gaps).toHaveLength(3);
  });

  it("pages stable first-parent positions, persists manifest bindings, and replays overlap after restart", async () => {
    const f = await fixture(), first = await f.commit("docs/note.md", "# One\nFirst revision.\n");
    const initial = await createSyntheticRepositorySource(config(f.path, first));
    await applySyncPage(new JsonFixtureKnowledgeStore(f.storePath), await initial.readPage({ fromPosition: 0, pageSize: 1 }));
    await f.commit("unlisted.md", "Excluded by exact allowlist.\n");
    const last = await f.commit("docs/note.md", "# Three\nUpdated revision.\n");
    const next = await createSyntheticRepositorySource(config(f.path, last, { previousManifest: initial.manifest }));
    expect(next.manifest.configFingerprint).toBe(initial.manifest.configFingerprint);
    const resumed = new JsonFixtureKnowledgeStore(f.storePath);
    const position = await getResumePosition(resumed, source, 1);
    const result = await applySyncPage(resumed, await next.readPage({ fromPosition: position.fromPosition }));
    expect(result).toEqual({ applied: 1, duplicates: 1, stale: 0 });
    const restarted = new JsonFixtureKnowledgeStore(f.storePath);
    expect((await restarted.listLatest(scope))[0]).toMatchObject({ revision: 3000, title: "Three" });
    expect((await restarted.snapshot()).checkpoints[0]).toMatchObject({ highWatermark: 3, sourceFingerprint: next.manifest.configFingerprint, sourceHistory: { headSha: last, commits: next.manifest.commits } });
    expect(await applySyncPage(restarted, await next.readPage({ fromPosition: 0 }))).toMatchObject({ applied: 0, duplicates: 2 });
  });

  it("requires exact repository identity and pinned head, with a separate explicit fixture constructor", async () => {
    const f = await fixture(), sha = await f.commit("docs/note.md", "# Note\n");
    const { fixtureIdentity: _fixture, ...realConfig } = config(f.path, sha);
    await expect(createRepositorySource(realConfig)).rejects.toThrow("repository_identity_mismatch");
    await expect(createRepositorySource(config(f.path, sha) as never)).rejects.toThrow("repository_config_invalid");
    await expect(createSyntheticRepositorySource(config(f.path, sha, { expectedHeadSha: "a".repeat(40) }))).rejects.toThrow("repository_head_mismatch");
    git(f.path, "remote", "set-url", "origin", "https://github.com/SpineInnovTech/spineworkspace-live.git");
    await expect(createRepositorySource(realConfig)).rejects.toThrow("repository_identity_mismatch");
    await expect(createSyntheticRepositorySource(config(f.path, sha))).rejects.toThrow("repository_identity_mismatch");
  });

  it("rejects traversal, symlinks, oversize bytes and invalid UTF-8 without advancing a checkpoint", async () => {
    const f = await fixture(), sha = await f.commit("docs/note.md", "# Initial\n");
    for (const path of ["../escape.md", "/absolute.md", "docs/../note.md", "docs\\note.md", ":(glob)*.md"]) {
      await expect(createSyntheticRepositorySource(config(f.path, sha, { allowedPaths: [path] }))).rejects.toThrow("repository_path_invalid");
    }
    const oversized = await createSyntheticRepositorySource(config(f.path, sha, { maxBlobBytes: 3 }));
    await expect(oversized.readPage({ fromPosition: 0 })).rejects.toThrow("repository_document_oversized");
    const binarySha = await f.commit("docs/note.md", new Uint8Array([0xff, 0xfe, 0x61]));
    const binary = await createSyntheticRepositorySource(config(f.path, binarySha));
    await expect(binary.readPage({ fromPosition: 1 })).rejects.toThrow("repository_document_not_utf8");
    await rm(join(f.path, "docs/note.md"));
    await symlink("../../outside.md", join(f.path, "docs/note.md"));
    git(f.path, "add", "docs/note.md"); git(f.path, "-c", "commit.gpgSign=false", "commit", "-m", "Synthetic symlink fixture");
    const linked = await createSyntheticRepositorySource(config(f.path, git(f.path, "rev-parse", "HEAD")));
    await expect(linked.readPage({ fromPosition: 2 })).rejects.toThrow("repository_entry_not_regular_file");
    expect((await new JsonFixtureKnowledgeStore(f.storePath).snapshot()).checkpoints).toHaveLength(0);
  });

  it("rejects a rewritten first-parent lineage through both previous manifest and durable checkpoint", async () => {
    const f = await fixture(), root = await f.commit("docs/note.md", "# Root\n");
    const oldHead = await f.commit("docs/note.md", "# Old branch\n");
    const oldSource = await createSyntheticRepositorySource(config(f.path, oldHead));
    await applySyncPage(new JsonFixtureKnowledgeStore(f.storePath), await oldSource.readPage({ fromPosition: 0 }));
    git(f.path, "reset", "--hard", root);
    const newHead = await f.commit("docs/note.md", "# Rewritten branch\n");
    await expect(createSyntheticRepositorySource(config(f.path, newHead, { previousManifest: oldSource.manifest }))).rejects.toThrow("repository_history_rewritten");
    const rewritten = await createSyntheticRepositorySource(config(f.path, newHead));
    await expect(applySyncPage(new JsonFixtureKnowledgeStore(f.storePath), await rewritten.readPage({ fromPosition: 0 }))).rejects.toMatchObject({ code: "source_history_rewritten" });
    expect((await new JsonFixtureKnowledgeStore(f.storePath).listLatest(scope))[0].title).toBe("Old branch");
  });

  it("binds approval to exact commit/blob/content/source/ACL and applies same-commit revocations by revision", async () => {
    const f = await fixture(), sha = await f.commit("docs/note.md", "# Approved source\nBody.\n");
    let state: "approved" | "revoked" = "approved", revision = 1;
    let observed: RepositoryApprovalBinding | undefined;
    const resolver = (binding: RepositoryApprovalBinding) => { observed = binding; return binding.commitSha === sha ? { state, revision, binding } : null; };
    const adapter = await createSyntheticRepositorySource(config(f.path, sha, { approvalResolver: resolver }));
    const store = new JsonFixtureKnowledgeStore(f.storePath);
    await applySyncPage(store, await adapter.readPage({ fromPosition: 0 }));
    expect(observed).toMatchObject({ repository: fixtureIdentity.repository, commitSha: sha, source, access, category: "knowledge" });
    expect(observed!.blobSha).toMatch(/^[a-f0-9]{40}$/); expect(observed!.contentSha256).toMatch(/^[a-f0-9]{64}$/);
    expect((await store.listLatest(scope))[0]).toMatchObject({ revision: 1001, approval: "approved" });
    state = "revoked"; revision = 2;
    const events = await adapter.reconcile({ positions: [1] });
    await reconcileLateEvents(new JsonFixtureKnowledgeStore(f.storePath), source, events, metadata(adapter));
    expect((await store.listLatest(scope))[0]).toMatchObject({ revision: 1002, approval: "revoked" });
    expect(await reconcileLateEvents(store, source, events, metadata(adapter))).toMatchObject({ duplicates: 1 });
    const nextHead = await f.commit("docs/note.md", "# Changed content requires new approval\n");
    const next = await createSyntheticRepositorySource(config(f.path, nextHead, { approvalResolver: resolver, previousManifest: adapter.manifest }));
    await applySyncPage(store, await next.readPage({ fromPosition: 1 }));
    expect((await store.listLatest(scope))[0]).toMatchObject({ revision: 2000, approval: "pending" });
  });

  it("rejects mismatched approval bindings and conflicting governance revisions", async () => {
    const f = await fixture(), sha = await f.commit("docs/note.md", "# Note\n");
    const wrong = await createSyntheticRepositorySource(config(f.path, sha, { approvalResolver: binding => ({ state: "approved", revision: 1, binding: { ...binding, contentSha256: "f".repeat(64) } }) }));
    await expect(wrong.readPage({ fromPosition: 0 })).rejects.toThrow("repository_approval_binding_mismatch");
    const invalidRevision = await createSyntheticRepositorySource(config(f.path, sha, { approvalResolver: binding => ({ state: "approved", revision: 1000, binding }) }));
    await expect(invalidRevision.readPage({ fromPosition: 0 })).rejects.toThrow("repository_approval_revision_invalid");
    const store = new JsonFixtureKnowledgeStore(f.storePath);
    const approved = await createSyntheticRepositorySource(config(f.path, sha, { approvalResolver: binding => ({ state: "approved", revision: 1, binding }) }));
    await applySyncPage(store, await approved.readPage({ fromPosition: 0 }));
    const revokedSameRevision = await createSyntheticRepositorySource(config(f.path, sha, { approvalResolver: binding => ({ state: "revoked", revision: 1, binding }) }));
    await expect(reconcileLateEvents(store, source, await revokedSameRevision.reconcile({ positions: [1] }), metadata(revokedSameRevision))).rejects.toMatchObject({ code: "record_revision_conflict" });
  });

  it("treats null as no new governance receipt and requires explicit revisioned revocation", async () => {
    const f = await fixture(), sha = await f.commit("docs/note.md", "# Note\n");
    const store = new JsonFixtureKnowledgeStore(f.storePath);
    const approved = await createSyntheticRepositorySource(config(f.path, sha, { approvalResolver: binding => ({ state: "approved", revision: 1, binding }) }));
    await applySyncPage(store, await approved.readPage({ fromPosition: 0 }));
    const noNewDecision = await createSyntheticRepositorySource(config(f.path, sha, { approvalResolver: () => null }));
    expect(await reconcileLateEvents(store, source, await noNewDecision.reconcile({ positions: [1] }), metadata(noNewDecision))).toMatchObject({ stale: 1 });
    expect((await store.listLatest(scope))[0]).toMatchObject({ approval: "approved", revision: 1001 });
    const unavailable = await createSyntheticRepositorySource(config(f.path, sha, { approvalResolver: () => { throw new Error("private authority store failure"); } }));
    await expect(unavailable.reconcile({ positions: [1] })).rejects.toThrow("repository_approval_unavailable");
    const revoked = await createSyntheticRepositorySource(config(f.path, sha, { approvalResolver: binding => ({ state: "revoked", revision: 2, binding }) }));
    await reconcileLateEvents(store, source, await revoked.reconcile({ positions: [1] }), metadata(revoked));
    expect((await store.listLatest(scope))[0]).toMatchObject({ approval: "revoked", revision: 1002 });
  });

  it("blocks source partition changes and metadata-free reconciliation or ingestion", async () => {
    const f = await fixture(), sha = await f.commit("docs/note.md", "# Note\n");
    const adapter = await createSyntheticRepositorySource(config(f.path, sha));
    const store = new JsonFixtureKnowledgeStore(f.storePath), page = await adapter.readPage({ fromPosition: 0 });
    await applySyncPage(store, page);
    const otherAcl = await createSyntheticRepositorySource(config(f.path, sha, { access: { ...access, allowedActorIds: ["other-reader"] } }));
    await expect(applySyncPage(store, await otherAcl.readPage({ fromPosition: 0 }))).rejects.toMatchObject({ code: "source_fingerprint_mismatch" });
    await expect(reconcileLateEvents(store, source, page.events)).rejects.toMatchObject({ code: "source_fingerprint_mismatch" });
    await expect(ingestVerifiedKnowledgeEvents(store, source, page.events)).rejects.toMatchObject({ code: "source_fingerprint_mismatch" });
    const { sourceFingerprint: _fingerprint, sourceHistory: _history, ...unbound } = page;
    await expect(applySyncPage(store, unbound)).rejects.toMatchObject({ code: "source_fingerprint_mismatch" });
  });

  it("durably binds direct ingestion and reconciliation extensions without advancing the cursor", async () => {
    const f = await fixture(), first = await f.commit("docs/note.md", "# First\n");
    const initial = await createSyntheticRepositorySource(config(f.path, first));
    const store = new JsonFixtureKnowledgeStore(f.storePath);
    await ingestVerifiedKnowledgeEvents(store, source, (await initial.readPage({ fromPosition: 0 })).events, metadata(initial));
    expect((await new JsonFixtureKnowledgeStore(f.storePath).snapshot()).checkpoints[0]).toMatchObject({ sourceFingerprint: initial.manifest.configFingerprint, highWatermark: 0 });
    const wrongPartition = await createSyntheticRepositorySource(config(f.path, first, { access: { ...access, ownerActorId: "other-owner" } }));
    await expect(ingestVerifiedKnowledgeEvents(store, source, (await wrongPartition.readPage({ fromPosition: 0 })).events, metadata(wrongPartition))).rejects.toMatchObject({ code: "source_fingerprint_mismatch" });
    await applySyncPage(store, await initial.readPage({ fromPosition: 0 }));
    const extensionSha = await f.commit("docs/note.md", "# First extension\n");
    const extended = await createSyntheticRepositorySource(config(f.path, extensionSha));
    await reconcileLateEvents(store, source, await extended.reconcile({ positions: [1] }), metadata(extended));
    expect((await new JsonFixtureKnowledgeStore(f.storePath).snapshot()).checkpoints[0]).toMatchObject({ highWatermark: 1, sourceHistory: { headSha: extensionSha } });
    git(f.path, "reset", "--hard", first);
    const divergentSha = await f.commit("docs/note.md", "# Divergent extension\n");
    const divergent = await createSyntheticRepositorySource(config(f.path, divergentSha));
    await expect(reconcileLateEvents(new JsonFixtureKnowledgeStore(f.storePath), source, await divergent.reconcile({ positions: [1] }), metadata(divergent))).rejects.toMatchObject({ code: "source_history_rewritten" });
  });

  it("rejects cursors beyond frozen history and cannot adopt an unbound existing source partition", async () => {
    const f = await fixture(), sha = await f.commit("docs/note.md", "# Note\n");
    const adapter = await createSyntheticRepositorySource(config(f.path, sha));
    const page = await adapter.readPage({ fromPosition: 0 });
    const store = new JsonFixtureKnowledgeStore(f.storePath);
    await expect(applySyncPage(store, { ...page, events: [], throughPosition: 999 })).rejects.toThrow("repository_cursor_beyond_history");
    await applySyncPage(store, page);
    const snapshot = await store.snapshot();
    snapshot.checkpoints[0].highWatermark = 999;
    expect(() => knowledgeSnapshotSchema.parse(snapshot)).toThrow("repository_cursor_beyond_history");
    const legacy = new JsonFixtureKnowledgeStore(join(f.path, "unbound.json"));
    await ingestVerifiedSyntheticEvents(legacy, source, page.events);
    await expect(applySyncPage(legacy, page)).rejects.toMatchObject({ code: "source_fingerprint_mismatch" });
  });

  it("emits deletion tombstones and models renames as path identities, not inferred history", async () => {
    const f = await fixture(), first = await f.commit("docs/note.md", "# Rename me\n");
    const configPaths = { allowedPaths: ["docs/note.md", "docs/renamed.md"] };
    const initial = await createSyntheticRepositorySource(config(f.path, first, configPaths));
    const store = new JsonFixtureKnowledgeStore(f.storePath);
    await applySyncPage(store, await initial.readPage({ fromPosition: 0 }));
    git(f.path, "mv", "docs/note.md", "docs/renamed.md"); git(f.path, "-c", "commit.gpgSign=false", "commit", "-m", "Synthetic rename");
    const next = await createSyntheticRepositorySource(config(f.path, git(f.path, "rev-parse", "HEAD"), { ...configPaths, previousManifest: initial.manifest }));
    const renamed = await next.readPage({ fromPosition: 1 });
    expect(renamed.events.map(event => event.record.approval).sort()).toEqual(["pending", "tombstone"]);
    expect(renamed.events.find(event => event.record.approval === "tombstone")!.record.text).toBe("");
    await applySyncPage(store, renamed);
    expect(await store.listLatest({ ...scope, tenantId: "different-tenant" })).toEqual([]);
    expect((await store.listLatest(scope)).map(record => record.approval).sort()).toEqual(["pending", "tombstone"]);
  });
});
