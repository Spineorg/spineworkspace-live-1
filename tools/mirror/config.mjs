import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
export const SOURCE = Object.freeze({ fullName: 'SpineInnovTech/spineworkspace-live-1', id: 1490594429, url: 'https://github.com/SpineInnovTech/spineworkspace-live-1.git' });
export const SHA = /^[a-f0-9]{40}$/;
export const UUID = /^\{[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}\}$/i;
const slug = /^[a-zA-Z0-9][a-zA-Z0-9_-]{0,95}$/;
export function digest(value) { return createHash('sha256').update(typeof value === 'string' || Buffer.isBuffer(value) ? value : JSON.stringify(value)).digest('hex'); }
export function validateMapping(input, { requireEnabled = true } = {}) {
  assert(input && input.version === 1, 'mirror_mapping_version_required');
  assert(['initial-seed', 'seed-verification', 'bitbucket-primary'].includes(input.phase), 'cutover_phase_required');
  assert.equal(input.source?.fullName, SOURCE.fullName, 'mirror_source_rejected');
  assert.equal(input.source?.id, SOURCE.id, 'mirror_source_id_rejected');
  assert.equal(input.source?.url, SOURCE.url, 'mirror_source_url_rejected');
  assert.equal(input.source?.private, true, 'private_source_required');
  if (requireEnabled) assert.equal(input.enabled, true, 'mirror_not_activated');
  const d = input.destination;
  assert(d && d.verified === true && d.private === true, 'verified_private_destination_required');
  for (const key of ['workspaceUuid', 'projectUuid', 'repositoryUuid']) assert.match(d[key] ?? '', UUID, `destination_${key}_required`);
  assert.match(d.workspace ?? '', slug, 'destination_workspace_required');
  assert.match(d.repository ?? '', slug, 'destination_repository_required');
  assert.notEqual(d.repository.toLowerCase(), 'spineworkspace-live', 'old_repository_rejected');
  assert.equal(d.fullName, `${d.workspace}/${d.repository}`, 'destination_full_name_mismatch');
  assert.equal(d.url, `https://bitbucket.org/${d.fullName}.git`, 'destination_url_rejected');
  assert(typeof d.verifiedAt === 'string' && Number.isFinite(Date.parse(d.verifiedAt)), 'destination_verification_time_required');
  assert(typeof d.reviewReference === 'string' && d.reviewReference.trim().length >= 8, 'destination_owner_review_required');
  assert(Array.isArray(input.refs) && input.refs.length > 0 && input.refs.length <= 8, 'explicit_branch_allowlist_required');
  assert.equal(new Set(input.refs).size, input.refs.length, 'duplicate_branch_ref');
  for (const ref of input.refs) {
    assert(typeof ref === 'string' && /^refs\/heads\/[a-zA-Z0-9][a-zA-Z0-9._/-]{0,180}$/.test(ref), 'branch_ref_rejected');
    assert(!ref.includes('..') && !ref.includes('//') && !ref.endsWith('/') && !ref.endsWith('.lock'), 'branch_ref_rejected');
  }
  if (input.preSeedRefs != null) {
    assert(input.phase === 'initial-seed', 'pre_seed_baseline_initial_seed_only');
    assert(typeof input.preSeedRefs === 'object' && !Array.isArray(input.preSeedRefs), 'pre_seed_baseline_object_required');
    const baseline = Object.entries(input.preSeedRefs);
    assert(baseline.length >= 1 && baseline.length <= 256, 'pre_seed_baseline_size_required');
    for (const [ref, sha] of baseline) {
      assert(typeof ref === 'string' && /^refs\/heads\/[a-zA-Z0-9][a-zA-Z0-9._/-]{0,180}$/.test(ref) && !ref.includes('..') && !ref.includes('//') && !ref.endsWith('/') && !ref.endsWith('.lock'), 'pre_seed_baseline_ref_rejected');
      assert.match(sha ?? '', SHA, 'pre_seed_baseline_sha_required');
    }
  }
  if (input.phase === 'seed-verification') {
    assert.match(input.seed?.sha ?? '', SHA, 'reviewed_seed_sha_required');
    assert(input.refs.includes(input.seed?.ref), 'reviewed_seed_ref_required');
    assert(typeof input.seed.reviewReference === 'string' && input.seed.reviewReference.trim().length >= 8, 'reviewed_seed_record_required');
  }
  if (input.phase === 'bitbucket-primary') {
    assert(typeof input.cutover?.reviewReference === 'string' && input.cutover.reviewReference.trim().length >= 8, 'owner_cutover_acceptance_required');
    assert(typeof input.cutover.acceptedAt === 'string' && Number.isFinite(Date.parse(input.cutover.acceptedAt)), 'cutover_acceptance_time_required');
    assert.match(input.cutover.verifiedSeedSha ?? '', SHA, 'verified_seed_record_required');
    assert(typeof input.cutover.verificationRunUrl === 'string' && input.cutover.verificationRunUrl.startsWith(`https://bitbucket.org/${d.fullName}/pipelines/results/`) && /^[1-9]\d*$/.test(input.cutover.verificationRunUrl.split('/').at(-1)), 'verified_seed_run_record_required');
  }
  return structuredClone(input);
}
export function mappingFingerprint(mapping, { requireEnabled = true } = {}) {
  const m = validateMapping(mapping, { requireEnabled });
  return digest({ version: m.version, phase: m.phase, seed: m.seed ?? null, cutover: m.cutover ?? null, source: m.source, destination: m.destination, refs: [...m.refs].sort(), preSeedRefs: m.preSeedRefs ?? null });
}
export function verifyDestinationMetadata(mapping, body) {
  const d = validateMapping(mapping).destination;
  assert.equal(body?.uuid, d.repositoryUuid, 'destination_repository_uuid_mismatch');
  assert.equal(body?.full_name, d.fullName, 'destination_full_name_mismatch');
  assert.equal(body?.is_private, true, 'private_destination_required');
  assert.equal(body?.workspace?.uuid, d.workspaceUuid, 'destination_workspace_uuid_mismatch');
  assert.equal(body?.workspace?.slug, d.workspace, 'destination_workspace_mismatch');
  assert.equal(body?.project?.uuid, d.projectUuid, 'destination_project_uuid_mismatch');
  return true;
}
