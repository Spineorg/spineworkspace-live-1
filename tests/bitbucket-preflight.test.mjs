import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { bitbucketPreflight } from '../tools/mirror/bitbucket-preflight.mjs';

const API = 'https://api.bitbucket.org';
const seedRef = 'refs/heads/feat/knowledge-sync-slice-20261212';
const sha = () => 'a'.repeat(40);
function envFixture() {
  return {
    BITBUCKET_ACCESS_TOKEN: 'fixture-token-never-in-output',
    BITBUCKET_EXPECTED_ACCOUNT_ID: '712020:39a6adf2-bdd1-47ad-b894-a6035659dc77',
    BITBUCKET_EXPECTED_USER_UUID: '{99999999-9999-9999-9999-999999999999}',
    INITIAL_SEED_SHA: sha(),
    INITIAL_SEED_REF: seedRef,
    INITIAL_SEED_REVIEW_REFERENCE: 'owner-reviewed-fixture',
  };
}
const userPayload = { account_id: envFixture().BITBUCKET_EXPECTED_ACCOUNT_ID, uuid: envFixture().BITBUCKET_EXPECTED_USER_UUID };
const repoPayload = {
  name: 'spineworkspace-live-1', full_name: 'iworg/spineworkspace-live-1', scm: 'git', is_private: true,
  uuid: '{1898a72b-2d25-4d70-84ad-7fd418797687}',
  workspace: { slug: 'iworg', uuid: '{a907bbea-eb60-4604-ac29-c0753c03da34}' },
  project: { uuid: '{5b8947e2-bc4d-4f03-ba1b-cc3ef3b824ad}' },
};
function responder({ user = userPayload, repo = repoPayload, permissions = [{ repository: { full_name: 'iworg/spineworkspace-live-1' }, permission: 'admin' }], userUrl = `${API}/2.0/user`, permissionNext = null } = {}) {
  const calls = [];
  const fetchImpl = async (url, options) => {
    calls.push({ url, options });
    let body;
    if (url.includes('/2.0/user/workspaces/iworg/permissions/repositories')) body = { values: permissions, ...(permissionNext ? { next: permissionNext } : {}) };
    else if (url === userUrl) body = user;
    else if (url.includes('/2.0/repositories/iworg')) body = repo;
    else body = {};
    return { status: 200, url, async text() { return JSON.stringify(body); } };
  };
  return { fetchImpl, calls };
}
const noRefs = async () => '';

test('preflight requires owner-verified identity and rejects mismatches', async () => {
  const { fetchImpl } = responder();
  await assert.rejects(bitbucketPreflight({ ...envFixture(), BITBUCKET_EXPECTED_USER_UUID: 'broken' }, { fetchImpl, refsProvider: noRefs }), /owner_verified_user_uuid_required/);
  const wrongAccount = responder({ user: { ...userPayload, account_id: '712020:someone-else' } });
  await assert.rejects(bitbucketPreflight(envFixture(), { fetchImpl: wrongAccount.fetchImpl, refsProvider: noRefs }), /authenticated_account_id_mismatch/);
  const wrongUuid = responder({ user: { ...userPayload, uuid: '{88888888-8888-8888-8888-888888888888}' } });
  await assert.rejects(bitbucketPreflight(envFixture(), { fetchImpl: wrongUuid.fetchImpl, refsProvider: noRefs }), /authenticated_user_uuid_mismatch/);
});

test('preflight rejects non-git, public, wrong-name or uuid-less repositories', async () => {
  for (const repo of [
    { ...repoPayload, scm: 'hg' },
    { ...repoPayload, is_private: false },
    { ...repoPayload, full_name: 'iworg/spineworkspace-live' },
    { ...repoPayload, uuid: undefined },
    { ...repoPayload, workspace: { slug: 'iworg', uuid: undefined } },
    { ...repoPayload, project: { uuid: undefined } },
  ]) {
    const { fetchImpl } = responder({ repo });
    await assert.rejects(bitbucketPreflight(envFixture(), { fetchImpl, refsProvider: noRefs }));
  }
});

test('preflight requires write or admin effective permission and stays read-only', async () => {
  const readOnly = responder({ permissions: [{ repository: { full_name: 'iworg/spineworkspace-live-1' }, permission: 'read' }] });
  await assert.rejects(bitbucketPreflight(envFixture(), { fetchImpl: readOnly.fetchImpl, refsProvider: noRefs }), /destination_write_permission_required/);
  const none = responder({ permissions: [] });
  await assert.rejects(bitbucketPreflight(envFixture(), { fetchImpl: none.fetchImpl, refsProvider: noRefs }), /effective_permission_unavailable/);
  for (const permission of ['write', 'admin']) {
    const { fetchImpl, calls } = responder({ permissions: [{ repository: { full_name: 'iworg/spineworkspace-live-1' }, permission }] });
    await bitbucketPreflight(envFixture(), { fetchImpl, refsProvider: noRefs });
    assert(calls.every(call => call.options.method === undefined || call.options.method === 'GET'));
    assert(calls.every(call => call.options.headers.authorization.startsWith('Bearer ')));
    assert(calls.some(call => call.url.includes('/2.0/user/workspaces/iworg/permissions/repositories')));
  }
  const { fetchImpl: basicFetch, calls: basicCalls } = responder({ permissions: [{ repository: { full_name: 'iworg/spineworkspace-live-1' }, permission: 'write' }] });
  await bitbucketPreflight({ ...envFixture(), BITBUCKET_BASIC_USERNAME: 'fixture-owner' }, { fetchImpl: basicFetch, refsProvider: noRefs });
  assert(basicCalls.every(call => call.options.headers.authorization.startsWith('Basic ')));
});

test('preflight rejects credential redirects and off-origin pagination', async () => {
  const evil = responder();
  const redirect = async (url, options) => { await evil.fetchImpl(url, options); return { status: 200, url: 'https://evil.example/collect', async text() { return '{}'; } }; };
  await assert.rejects(bitbucketPreflight(envFixture(), { fetchImpl: redirect, refsProvider: noRefs }), /credential_redirect_rejected/);
  const pagination = responder({ permissionNext: 'https://evil.example/next' });
  await assert.rejects(bitbucketPreflight(envFixture(), { fetchImpl: pagination.fetchImpl, refsProvider: noRefs }), /pagination_origin_rejected/);
});

test('preflight refs gate allows absent or exact single-ref replay without a baseline', async () => {
  const { fetchImpl } = responder();
  await bitbucketPreflight(envFixture(), { fetchImpl, refsProvider: noRefs });
  const replay = async () => `${sha()}\t${seedRef}\n`;
  await bitbucketPreflight(envFixture(), { fetchImpl, refsProvider: replay });
  const extra = async () => `${sha()}\t${seedRef}\n${sha()}\trefs/heads/other\n`;
  await assert.rejects(bitbucketPreflight(envFixture(), { fetchImpl, refsProvider: extra }), /preflight_destination_refs_unexpected/);
  const wrongSha = async () => `${'b'.repeat(40)}\t${seedRef}\n`;
  await assert.rejects(bitbucketPreflight(envFixture(), { fetchImpl, refsProvider: wrongSha }), /preflight_destination_refs_unexpected/);
});

test('preflight refs gate enforces the owner-reviewed baseline exactly', async () => {
  const { fetchImpl } = responder();
  const baseline = { [seedRef]: sha(), 'refs/heads/main': 'b'.repeat(40), 'refs/heads/dev': 'c'.repeat(40) };
  const env = { ...envFixture(), PRE_SEED_REFS_JSON: JSON.stringify(baseline) };
  const exact = () => Object.entries(baseline).map(([ref, value]) => `${value}\t${ref}`).join('\n') + '\n';
  await bitbucketPreflight(env, { fetchImpl, refsProvider: exact });
  const drift = async () => Object.entries({ ...baseline, 'refs/heads/main': 'd'.repeat(40) }).map(([ref, value]) => `${value}\t${ref}`).join('\n') + '\n';
  await assert.rejects(bitbucketPreflight(env, { fetchImpl, refsProvider: drift }), /preflight_destination_baseline_mismatch/);
  const extraRef = async () => exact().trimEnd() + `\n${'e'.repeat(40)}\trefs/heads/extra\n`;
  await assert.rejects(bitbucketPreflight(env, { fetchImpl, refsProvider: extraRef }), /preflight_destination_baseline_mismatch/);
  const pinnedBaseline = { ...baseline, [seedRef]: 'f'.repeat(40) };
  const pinnedEnv = { ...env, PRE_SEED_REFS_JSON: JSON.stringify(pinnedBaseline) };
  const pinnedRefs = () => Object.entries(pinnedBaseline).map(([ref, value]) => `${value}\t${ref}`).join('\n') + '\n';
  await bitbucketPreflight(pinnedEnv, { fetchImpl, refsProvider: pinnedRefs });
});

test('preflight returns a disabled, credential-free, valid mapping with evidence', async () => {
  const { fetchImpl } = responder();
  const baseline = { [seedRef]: sha(), 'refs/heads/main': 'b'.repeat(40) };
  const env = { ...envFixture(), PRE_SEED_REFS_JSON: JSON.stringify(baseline) };
  const refs = async () => Object.entries(baseline).map(([ref, value]) => `${value}\t${ref}`).join('\n') + '\n';
  const result = await bitbucketPreflight(env, { fetchImpl, refsProvider: refs });
  assert.equal(result.state, 'verified_disabled');
  assert.equal(result.mapping.enabled, false);
  assert.equal(result.mapping.cutoverAccepted, false);
  assert.equal(result.mapping.phase, 'initial-seed');
  assert.deepEqual(result.mapping.refs, [seedRef]);
  assert.deepEqual(result.mapping.preSeedRefs, baseline);
  assert.equal(result.mapping.destination.fullName, 'iworg/spineworkspace-live-1');
  assert.equal(result.mapping.destination.url, 'https://bitbucket.org/iworg/spineworkspace-live-1.git');
  assert.equal(result.evidence.effectivePermission, 'admin');
  assert.equal(result.evidence.refsChecked, 2);
  const serialized = JSON.stringify(result);
  assert(!serialized.includes('fixture-token-never-in-output'));
});

test('Git ref transport never places credentials in the repository URL or process arguments', () => {
  const source = readFileSync(new URL('../tools/mirror/bitbucket-preflight.mjs', import.meta.url), 'utf8');
  assert(!source.includes('https://x-token-auth:${env.BITBUCKET_ACCESS_TOKEN}@bitbucket.org'));
  assert(!source.includes('@bitbucket.org/${DESTINATION_FULL_NAME}'));
  assert(source.includes("'http.https://bitbucket.org/.extraheader'"));
  assert(source.includes('`https://bitbucket.org/${DESTINATION_FULL_NAME}.git`'));
});
