// Read-only Bitbucket destination preflight. Never creates or updates a repository,
// ref, pipeline, webhook, deployment, or Netlify resource. The written mapping is
// always disabled: enabled=false, cutoverAccepted=false. Contains no credentials.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { SHA, SOURCE, UUID, mappingFingerprint, validateMapping } from './config.mjs';

const API = 'https://api.bitbucket.org';
const DESTINATION_FULL_NAME = 'iworg/spineworkspace-live-1';
const branchRef = /^refs\/heads\/[a-zA-Z0-9][a-zA-Z0-9._/-]{0,180}$/;

async function defaultRefsProvider(env) {
  const username = env.BITBUCKET_BASIC_USERNAME || 'x-token-auth';
  const authorization = Buffer.from(`${username}:${env.BITBUCKET_ACCESS_TOKEN}`).toString('base64');
  const gitEnvironment = {
    PATH: process.env.PATH,
    HOME: process.env.HOME ?? '',
    GIT_TERMINAL_PROMPT: '0',
    GIT_CONFIG_NOSYSTEM: '1',
    GIT_CONFIG_GLOBAL: '/dev/null',
    GIT_CONFIG_COUNT: '2',
    GIT_CONFIG_KEY_0: 'core.hooksPath',
    GIT_CONFIG_VALUE_0: '/dev/null',
    GIT_CONFIG_KEY_1: 'http.https://bitbucket.org/.extraheader',
    GIT_CONFIG_VALUE_1: `Authorization: Basic ${authorization}`,
  };
  const result = spawnSync('git', ['ls-remote', '--refs', `https://bitbucket.org/${DESTINATION_FULL_NAME}.git`], {
    encoding: 'utf8', timeout: 30000, env: gitEnvironment,
  });
  assert.equal(result.status, 0, 'destination_refs_unavailable');
  return result.stdout;
}

export async function bitbucketPreflight(env, { fetchImpl = fetch, refsProvider = defaultRefsProvider } = {}) {
  assert(typeof env.BITBUCKET_ACCESS_TOKEN === 'string' && env.BITBUCKET_ACCESS_TOKEN.length > 0, 'bitbucket_api_token_required');
  assert(typeof env.BITBUCKET_EXPECTED_ACCOUNT_ID === 'string' && env.BITBUCKET_EXPECTED_ACCOUNT_ID.length > 0, 'owner_verified_account_id_required');
  assert.match(env.BITBUCKET_EXPECTED_USER_UUID ?? '', UUID, 'owner_verified_user_uuid_required');
  assert.match(env.INITIAL_SEED_SHA ?? '', SHA, 'reviewed_initial_sha_required');
  assert(branchRef.test(env.INITIAL_SEED_REF ?? ''), 'initial_seed_ref_required');
  assert(typeof env.INITIAL_SEED_REVIEW_REFERENCE === 'string' && env.INITIAL_SEED_REVIEW_REFERENCE.trim().length >= 8, 'owner_seed_review_reference_required');
  const baseline = env.PRE_SEED_REFS_JSON != null && env.PRE_SEED_REFS_JSON !== '' ? JSON.parse(env.PRE_SEED_REFS_JSON) : null;
  if (baseline != null) {
    assert(typeof baseline === 'object' && !Array.isArray(baseline), 'pre_seed_baseline_object_required');
    const entries = Object.entries(baseline);
    assert(entries.length >= 1 && entries.length <= 256, 'pre_seed_baseline_size_required');
    for (const [ref, sha] of entries) {
      assert(branchRef.test(ref), 'pre_seed_baseline_ref_rejected');
      assert.match(sha ?? '', SHA, 'pre_seed_baseline_sha_required');
    }
  }
  const token = env.BITBUCKET_ACCESS_TOKEN;
  const authorization = env.BITBUCKET_BASIC_USERNAME
    ? `Basic ${Buffer.from(`${env.BITBUCKET_BASIC_USERNAME}:${token}`).toString('base64')}`
    : `Bearer ${token}`;
  const get = async path => {
    const url = `${API}${path}`;
    const response = await fetchImpl(url, { headers: { authorization, accept: 'application/json' }, redirect: 'error', signal: AbortSignal.timeout(15000) });
    assert.equal(response.status, 200, 'bitbucket_api_status_rejected');
    assert.equal(new URL(response.url).origin, API, 'credential_redirect_rejected');
    const text = await response.text();
    assert(text.length <= 1024 * 1024, 'api_response_oversized');
    return JSON.parse(text);
  };
  const user = await get('/2.0/user');
  assert.equal(user.account_id, env.BITBUCKET_EXPECTED_ACCOUNT_ID, 'authenticated_account_id_mismatch');
  assert.equal(user.uuid, env.BITBUCKET_EXPECTED_USER_UUID, 'authenticated_user_uuid_mismatch');
  const repo = await get(`/2.0/repositories/${DESTINATION_FULL_NAME}`);
  assert.equal(repo.full_name, DESTINATION_FULL_NAME, 'repository_full_name_mismatch');
  assert.equal(repo.scm, 'git', 'repository_scm_rejected');
  assert.equal(repo.is_private, true, 'private_destination_required');
  assert.match(repo.uuid ?? '', UUID, 'repository_uuid_required');
  assert.equal(repo.workspace?.slug, 'iworg', 'workspace_mismatch');
  assert.match(repo.workspace?.uuid ?? '', UUID, 'workspace_uuid_required');
  assert.match(repo.project?.uuid ?? '', UUID, 'project_uuid_required');
  const query = encodeURIComponent(`repository.name="${repo.name}"`);
  const permissions = await get(`/2.0/user/workspaces/iworg/permissions/repositories?q=${query}&pagelen=100`);
  if (permissions.next) {
    assert.equal(new URL(permissions.next).origin, API, 'pagination_origin_rejected');
    throw new Error('effective_permission_pagination_required');
  }
  const mine = (permissions.values ?? []).filter(p => p.repository?.full_name === DESTINATION_FULL_NAME);
  assert.equal(mine.length, 1, 'effective_permission_unavailable');
  assert(['admin', 'write'].includes(mine[0].permission), 'destination_write_permission_required');
  const refs = await refsProvider(env);
  assert(typeof refs === 'string' && refs.length <= 1024 * 1024, 'destination_refs_oversized');
  const actual = new Map(refs.split('\n').map(line => line.trim()).filter(line => line && !line.endsWith('\tHEAD')).map(line => { const [value, ref] = line.split('\t'); return [ref, value]; }));
  if (baseline != null) {
    assert.equal(actual.size, Object.keys(baseline).length, 'preflight_destination_baseline_mismatch');
    for (const [ref, sha] of Object.entries(baseline)) assert.equal(actual.get(ref), sha, 'preflight_destination_baseline_mismatch');
  } else {
    assert(actual.size === 0 || (actual.size === 1 && actual.get(env.INITIAL_SEED_REF) === env.INITIAL_SEED_SHA), 'preflight_destination_refs_unexpected');
  }
  const mapping = {
    version: 1,
    enabled: false,
    cutoverAccepted: false,
    phase: 'initial-seed',
    source: { ...SOURCE, private: true },
    destination: {
      verified: true,
      private: true,
      workspace: repo.workspace.slug,
      repository: repo.name,
      fullName: repo.full_name,
      url: `https://bitbucket.org/${repo.full_name}.git`,
      workspaceUuid: repo.workspace.uuid,
      projectUuid: repo.project.uuid,
      repositoryUuid: repo.uuid,
      verifiedAt: new Date().toISOString(),
      reviewReference: env.INITIAL_SEED_REVIEW_REFERENCE,
    },
    refs: [env.INITIAL_SEED_REF],
    ...(baseline != null ? { preSeedRefs: baseline } : {}),
  };
  validateMapping(mapping, { requireEnabled: false });
  const evidence = {
    provider: 'bitbucket',
    readOnly: true,
    authenticatedAccountId: user.account_id,
    authenticatedUserUuid: user.uuid,
    effectivePermission: mine[0].permission,
    repository: repo.full_name,
    repositoryUuid: repo.uuid,
    workspaceUuid: repo.workspace.uuid,
    projectUuid: repo.project.uuid,
    refsChecked: actual.size,
    baseline: baseline != null,
    mappingFingerprint: mappingFingerprint(mapping, { requireEnabled: false }),
    enabled: false,
    cutoverAccepted: false,
  };
  return { operation: 'bitbucket_destination_preflight', state: 'verified_disabled', mapping, evidence };
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  try {
    const { mapping, evidence } = await bitbucketPreflight(process.env);
    const out = process.env.BITBUCKET_MAPPING_OUT || 'bitbucket-mapping.review.json';
    writeFileSync(out, JSON.stringify(mapping, null, 2) + '\n');
    console.log(JSON.stringify({ ...evidence, mappingFile: out }));
  } catch {
    console.error(JSON.stringify({ operation: 'bitbucket_destination_preflight', state: 'held', enabled: false, cutoverAccepted: false, note: 'preflight_failed_review_required' }));
    process.exitCode = 1;
  }
}
