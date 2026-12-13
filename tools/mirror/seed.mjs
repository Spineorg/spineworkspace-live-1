// One owner-reviewed initial snapshot, never a webhook or steady-state sync.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { SHA, validateMapping } from './config.mjs';
import { mirrorEvent } from './worker.mjs';
export async function seedRepository(mapping, { sha, ref, reviewReference }, options = {}) {
  const m = validateMapping(mapping);
  assert.equal(m.phase, 'initial-seed', 'initial_seed_phase_required');
  assert.match(sha ?? '', SHA, 'reviewed_initial_sha_required');
  assert(m.refs.includes(ref), 'seed_ref_not_allowlisted');
  assert(typeof reviewReference === 'string' && reviewReference.trim().length >= 8, 'owner_seed_review_required');
  const result = await mirrorEvent(m, { ref, before: '0'.repeat(40), after: sha }, { ...options, ownerSeed: true });
  return { ...result, operation: 'owner_initial_seed', reviewReference, sourceRepository: m.source.fullName, destinationRepository: m.destination.fullName, ref };
}
if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  try {
    assert.equal(process.env.RUN_INITIAL_BITBUCKET_SEED, '1', 'initial_seed_activation_required');
    assert(process.env.SPINE_MIRROR_MAPPING_FILE, 'reviewed_mapping_path_required');
    const mapping = JSON.parse(readFileSync(process.env.SPINE_MIRROR_MAPPING_FILE, 'utf8'));
    const result = await seedRepository(mapping, { sha: process.env.INITIAL_SEED_SHA, ref: process.env.INITIAL_SEED_REF, reviewReference: process.env.INITIAL_SEED_REVIEW_REFERENCE }, {
      credentials: { githubToken: process.env.GITHUB_SOURCE_READ_TOKEN, bitbucketToken: process.env.BITBUCKET_MIRROR_WRITE_TOKEN, bitbucketUsername: process.env.BITBUCKET_MIRROR_USERNAME },
    });
    console.log(JSON.stringify(result));
  } catch { console.error(JSON.stringify({ operation: 'owner_initial_seed', state: 'held', reason: 'initial_seed_failed_review_required' })); process.exitCode = 1; }
}
