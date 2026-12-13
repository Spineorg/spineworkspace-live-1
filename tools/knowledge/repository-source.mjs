/** Read-only local Git object adapter. No fetch, checkout, provider SDK, shell,
 * credential helper or worktree content is used. Runtime composition must keep
 * config, approvalResolver and previousManifest server-owned. */
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { resolve } from "node:path";
import { knowledgeSourceSchema, knowledgeRecordSchema, syncPageSchema, verifiedKnowledgeEventSchema } from "../../services/knowledge/src/sync/contracts.ts";

export const AUTHORIZED_REPOSITORY = "Spineorg/spineworkspace-live-1";
const authorizedOwners = ["Spineorg", "SpineInnovTech"];
const shaPattern = /^[a-f0-9]{40}$/;
const hash = value => createHash("sha256").update(value).digest("hex");
function canonical(value) {
  if (value === null || typeof value !== "object") return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(canonical).join(",")}]`;
  return `{${Object.keys(value).sort().map(key => `${JSON.stringify(key)}:${canonical(value[key])}`).join(",")}}`;
}
function fail(code) { throw new Error(code); }
function keys(value, allowed, required = allowed) {
  if (!value || typeof value !== "object" || Array.isArray(value)) fail("repository_config_invalid");
  if (Object.keys(value).some(key => !allowed.includes(key)) || required.some(key => !Object.hasOwn(value, key))) fail("repository_config_invalid");
}
function integer(value, minimum, maximum, code = "repository_config_invalid") {
  if (!Number.isSafeInteger(value) || value < minimum || value > maximum) fail(code);
  return value;
}
function frozen(value) {
  if (value && typeof value === "object") { for (const child of Object.values(value)) frozen(child); Object.freeze(value); }
  return value;
}
function allowedPath(value) {
  if (typeof value !== "string" || value.length > 512 || !/\.(md|markdown)$/i.test(value) || /[\\\0:*?\[\]]/.test(value) || value.startsWith("/") || value.startsWith("-") || value.split("/").some(part => !part || [".", "..", ".git"].includes(part))) fail("repository_path_invalid");
  return value;
}
function repositoryIdentity(origin) {
  const owners = authorizedOwners.join("|");
  if (new RegExp(`^git@github\\.com:(?:${owners})/spineworkspace-live-1(?:\\.git)?$`).test(origin)) return AUTHORIZED_REPOSITORY;
  let parsed;
  try { parsed = new URL(origin); } catch { fail("repository_identity_mismatch"); }
  if (parsed.hostname !== "github.com" || parsed.password || parsed.search || parsed.hash || parsed.port || !["https:", "ssh:"].includes(parsed.protocol) || (parsed.protocol === "https:" && parsed.username) || (parsed.protocol === "ssh:" && parsed.username !== "git")) fail("repository_identity_mismatch");
  if (!new RegExp(`^/(?:${owners})/spineworkspace-live-1(?:\\.git)?$`).test(parsed.pathname)) fail("repository_identity_mismatch");
  return AUTHORIZED_REPOSITORY;
}

function gitClient(path, timeoutMs) {
  const environment = Object.fromEntries(Object.entries(process.env).filter(([key]) => !key.startsWith("GIT_")));
  Object.assign(environment, { GIT_CONFIG_NOSYSTEM: "1", GIT_CONFIG_GLOBAL: "/dev/null", GIT_TERMINAL_PROMPT: "0", GIT_NO_REPLACE_OBJECTS: "1", GIT_NO_LAZY_FETCH: "1", GIT_OPTIONAL_LOCKS: "0" });
  return (arguments_, maxBuffer = 2_000_000, optional = false) => {
    try { return execFileSync("git", ["-C", path, ...arguments_], { env: environment, timeout: timeoutMs, maxBuffer, stdio: ["ignore", "pipe", "pipe"] }); }
    catch (error) {
      if (optional && error.status === 1) return null;
      // Do not leak local paths, Git config, document data, or credential-shaped
      // remote URLs from subprocess stderr into route errors or persisted jobs.
      fail(error.code === "ETIMEDOUT" ? "repository_git_timeout" : "repository_git_read_failed");
    }
  };
}

export async function createRepositorySource(config) {
  return create(config, null);
}
export async function createSyntheticRepositorySource(config) {
  keys(config, ["repositoryPath", "ref", "expectedHeadSha", "source", "allowedPaths", "access", "category", "previousManifest", "approvalResolver", "maxBlobBytes", "timeoutMs", "maxCommits", "fixtureIdentity"], ["repositoryPath", "ref", "expectedHeadSha", "source", "allowedPaths", "access", "category", "fixtureIdentity"]);
  keys(config.fixtureIdentity, ["kind", "repository", "origin"]);
  if (config.fixtureIdentity.kind !== "synthetic_local_git" || typeof config.fixtureIdentity.repository !== "string" || !/^fixture\/[A-Za-z0-9._-]+$/.test(config.fixtureIdentity.repository) || typeof config.fixtureIdentity.origin !== "string" || !/^https:\/\/fixtures\.example\.test\/[A-Za-z0-9._/-]+$/.test(config.fixtureIdentity.origin)) fail("repository_fixture_identity_invalid");
  const { fixtureIdentity, ...remaining } = config;
  return create(remaining, fixtureIdentity);
}
async function create(input, fixtureIdentity) {
  keys(input, ["repositoryPath", "ref", "expectedHeadSha", "source", "allowedPaths", "access", "category", "previousManifest", "approvalResolver", "maxBlobBytes", "timeoutMs", "maxCommits"], ["repositoryPath", "ref", "expectedHeadSha", "source", "allowedPaths", "access", "category"]);
  if (typeof input.repositoryPath !== "string" || !input.repositoryPath || typeof input.ref !== "string" || (!shaPattern.test(input.ref) && !/^refs\/(heads|tags)\/[A-Za-z0-9][A-Za-z0-9._/-]*$/.test(input.ref)) || input.ref.includes("..") || !shaPattern.test(input.expectedHeadSha)) fail("repository_ref_invalid");
  if (input.approvalResolver !== undefined && typeof input.approvalResolver !== "function") fail("repository_approval_resolver_invalid");
  const source = knowledgeSourceSchema.parse(input.source);
  const access = knowledgeRecordSchema.shape.access.parse(input.access);
  const category = knowledgeRecordSchema.shape.category.parse(input.category);
  if (!Array.isArray(input.allowedPaths) || input.allowedPaths.length < 1 || input.allowedPaths.length > 20) fail("repository_paths_invalid");
  const paths = input.allowedPaths.map(allowedPath).sort();
  if (new Set(paths).size !== paths.length) fail("repository_paths_invalid");
  const maxBlobBytes = integer(input.maxBlobBytes ?? 100_000, 1, 100_000);
  const maxCommits = integer(input.maxCommits ?? 5000, 1, 10_000);
  const git = gitClient(resolve(input.repositoryPath), integer(input.timeoutMs ?? 5000, 100, 10_000));
  const origin = git(["config", "--local", "--get", "remote.origin.url"], 4096).toString("utf8").trim();
  let repository = AUTHORIZED_REPOSITORY;
  if (fixtureIdentity) {
    if (origin !== fixtureIdentity.origin) fail("repository_identity_mismatch");
    repository = fixtureIdentity.repository;
  } else repositoryIdentity(origin);
  if (git(["rev-parse", "--is-shallow-repository"], 32).toString("utf8").trim() !== "false" || git(["config", "--local", "--get", "extensions.partialClone"], 4096, true)) fail("repository_incomplete_history");
  const headSha = git(["rev-parse", "--verify", `${input.ref}^{commit}`], 128).toString("utf8").trim();
  if (headSha !== input.expectedHeadSha) fail("repository_head_mismatch");
  const history = git(["rev-list", "--first-parent", "--reverse", `--max-count=${maxCommits + 1}`, headSha], (maxCommits + 2) * 42).toString("utf8").trim().split("\n");
  if (!history.length || history.length > maxCommits || history.some(sha => !shaPattern.test(sha))) fail("repository_history_limit");
  const partition = { repository, mode: fixtureIdentity ? "synthetic_local_git" : "verified_local_repository", source, allowedPaths: paths, access, category, refSelector: shaPattern.test(input.ref) ? "pinned-commit" : input.ref, maxBlobBytes, rootCommit: history[0] };
  const manifestId = hash(canonical(partition));
  const manifest = frozen({ schemaVersion: 1, manifestId, configFingerprint: manifestId, ...partition, headSha, commits: history, totalPositions: history.length,
    coverage: { firstParentOnly: true, exactPathsOnly: true, renameIdentityPreserved: false, remoteFetch: false },
    gaps: ["Only first-parent history reachable from the pinned head is covered; other branches and second-parent commits are not enumerated.", "Only exact allowlisted Markdown paths are covered. Renames appear as deletion/addition when both paths are allowlisted; cross-path identity is not inferred.", "Missing, shallow, partial, symlink, non-UTF-8 or oversized content fails the page; no remote object fetching or silent skip is allowed."] });
  if (input.previousManifest) {
    const previous = input.previousManifest;
    if (previous.schemaVersion !== 1 || previous.manifestId !== manifestId || !Array.isArray(previous.commits) || previous.commits.length !== previous.totalPositions || !previous.commits.length || previous.headSha !== previous.commits.at(-1) || previous.commits.some((sha, index) => sha !== history[index])) fail("repository_history_rewritten");
    if (canonical({ repository: previous.repository, mode: previous.mode, source: previous.source, allowedPaths: previous.allowedPaths, access: previous.access, category: previous.category, refSelector: previous.refSelector, maxBlobBytes: previous.maxBlobBytes, rootCommit: previous.rootCommit }) !== canonical(partition)) fail("repository_partition_changed");
  }
  const entries = new Map();
  function entry(commitSha, path) {
    if (!commitSha) return null;
    const key = `${commitSha}:${path}`;
    if (entries.has(key)) return entries.get(key);
    const output = git(["ls-tree", "-z", "--full-tree", commitSha, "--", path], 4096);
    if (!output.length) { entries.set(key, null); return null; }
    const text = new TextDecoder("utf-8", { fatal: true }).decode(output);
    const match = /^(\d+) (blob|tree|commit) ([a-f0-9]{40})\t([^\0]+)\0$/.exec(text);
    if (!match || match[4] !== path || match[2] !== "blob" || !["100644", "100755"].includes(match[1])) fail("repository_entry_not_regular_file");
    const result = { mode: match[1], blobSha: match[3] }; entries.set(key, result); return result;
  }
  function blob(blobSha) {
    const size = Number(git(["cat-file", "-s", blobSha], 64).toString("utf8").trim());
    if (!Number.isSafeInteger(size) || size < 0 || size > maxBlobBytes) fail("repository_document_oversized");
    const bytes = git(["cat-file", "blob", blobSha], maxBlobBytes + 1);
    if (bytes.length !== size) fail("repository_blob_size_mismatch");
    let text;
    try { text = new TextDecoder("utf-8", { fatal: true }).decode(bytes); } catch { fail("repository_document_not_utf8"); }
    if (text.includes("\0")) fail("repository_document_not_utf8");
    return { text, contentSha256: hash(bytes) };
  }
  async function eventsAt(position) {
    integer(position, 1, history.length, "repository_position_invalid");
    const commitSha = history[position - 1];
    const parentSha = history[position - 2] ?? null;
    const events = [];
    let updatedAt;
    for (const path of paths) {
      const current = entry(commitSha, path), previous = entry(parentSha, path);
      if ((!current && !previous) || (current && previous && current.blobSha === previous.blobSha && current.mode === previous.mode)) continue;
      const deleted = current === null;
      const document = deleted ? { text: "", contentSha256: hash("") } : blob(current.blobSha);
      const binding = frozen({ repository, path, commitSha, blobSha: current?.blobSha ?? null, contentSha256: document.contentSha256, source: structuredClone(source), access: structuredClone(access), category });
      let approval = deleted ? "tombstone" : "pending", approvalRevision = 0, approvalReceiptSha256 = null;
      if (!deleted && input.approvalResolver) {
        // null means no new governed decision, not revocation. Previously
        // accepted immutable receipts remain valid until a higher revision
        // explicitly revokes them. Missing known authority/read errors must
        // throw in the resolver; never convert those failures to null.
        let receipt;
        try { receipt = await input.approvalResolver(structuredClone(binding)); }
        catch { fail("repository_approval_unavailable"); }
        if (receipt != null) {
          keys(receipt, ["state", "revision", "binding"]);
          if (!["approved", "revoked"].includes(receipt.state) || canonical(receipt.binding) !== canonical(binding)) fail("repository_approval_binding_mismatch");
          approvalRevision = integer(receipt.revision, 1, 999, "repository_approval_revision_invalid");
          approval = receipt.state;
          approvalReceiptSha256 = hash(canonical(receipt));
        }
      }
      if (!updatedAt) {
        const timestamp = git(["show", "--no-patch", "--format=%cI", commitSha], 128).toString("utf8").trim();
        const date = new Date(timestamp);
        if (!Number.isFinite(date.getTime())) fail("repository_commit_timestamp_invalid");
        updatedAt = date.toISOString();
      }
      const baseUrl = fixtureIdentity ? `https://fixtures.example.test/${repository}` : `https://github.com/${repository}`;
      const record = { schemaVersion: 1, ...source, id: `gitdoc-${hash(path)}`, revision: integer(position * 1000 + approvalRevision, 1, Number.MAX_SAFE_INTEGER), category, approval,
        title: document.text.match(/^#\s+(.+)$/m)?.[1]?.trim().slice(0, 300) || path.slice(0, 300), text: document.text, access,
        provenance: { sourceUrl: baseUrl, sourceRevision: `${commitSha}:${current?.blobSha ?? "deleted"}:${approvalRevision}`, link: deleted ? `${baseUrl}/commit/${commitSha}` : `${baseUrl}/blob/${commitSha}/${path.split("/").map(encodeURIComponent).join("/")}` }, updatedAt };
      const eventId = `git-${hash(canonical({ manifestId, path, commitSha, approvalRevision, approvalReceiptSha256 }))}`;
      const verification = fixtureIdentity ? { kind: "synthetic_fixture", verified: true, fixtureId: `git-${manifestId}` } : { kind: "local_repository", verified: true, repository: AUTHORIZED_REPOSITORY, commitSha, blobSha: current?.blobSha ?? null, contentSha256: document.contentSha256, path, manifestId, approvalRevision, approvalReceiptSha256 };
      events.push(verifiedKnowledgeEventSchema.parse({ schemaVersion: 1, eventId, sourcePosition: position, verification, record }));
    }
    return events;
  }
  return { manifest,
    async readPage(options) {
      keys(options, ["fromPosition", "pageSize"], ["fromPosition"]);
      const fromPosition = integer(options.fromPosition, 0, history.length, "repository_position_invalid");
      const throughPosition = Math.min(history.length, fromPosition + integer(options.pageSize ?? 25, 1, 50));
      const events = [];
      for (let position = fromPosition + 1; position <= throughPosition; position++) events.push(...await eventsAt(position));
      return syncPageSchema.parse({ source, sourceFingerprint: manifestId, sourceHistory: { headSha, commits: history }, fromPosition, throughPosition, complete: true, events });
    },
    async reconcile(options) {
      keys(options, ["positions"]);
      if (!Array.isArray(options.positions) || options.positions.length > 50 || new Set(options.positions).size !== options.positions.length) fail("repository_positions_invalid");
      const events = [];
      for (const position of [...options.positions].sort((a, b) => a - b)) events.push(...await eventsAt(position));
      return events;
    },
  };
}
