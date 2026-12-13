import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { migrationFiles, expectedTables, verifyDatabase, verifyHttp, verifyCleanup, withCleanup } from '../tools/ci/docker-smoke-validation.mjs';
import { fixtureRunner } from '../tools/mirror/testing.mjs';
import { assertRunner, redact } from './docker-runtime-smoke.mjs';

const read = path => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');
const sqlFiles = migrationFiles.map(name => read(`packages/database/migrations/${name}`));
const tables = expectedTables(sqlFiles);
const validDatabase = () => ({ ping: 1, expected: tables, tables, tenant: { id: 'tenant-customer-zero', profile: 'customer_zero' }, workspace: { id: 'workspace-customer-zero', tenant_id: 'tenant-customer-zero' }, principal: { tenant_id: 'tenant-customer-zero', profile_verified: 0 } });
const validHttp = () => ({ livenessStatus: 200, liveness: { service: 'platform', evidence: 'process_observation' }, readinessStatus: 503, readiness: { ready: false, evidence: 'configuration_observation', checks: [{ id: 'identity', state: 'configuration_required' }] }, protectedStatus: 503, protectedBody: { reason: 'one_auth_not_configured' } });

test('migration proof checks every authoritative MySQL table and Customer Zero seed', () => {
  const proof = verifyDatabase(validDatabase());
  assert(proof.tables.includes('fabric_artifacts'));
  assert(proof.tables.includes('billing_customers'));
  assert.equal(proof.customerZero.identityVerified, false);
  assert.throws(() => verifyDatabase({ ...validDatabase(), tables: tables.slice(1) }), /missing migrated tables/);
  assert.throws(() => verifyDatabase({ ...validDatabase(), tenant: { id: 'wrong', profile: 'customer_zero' } }));
  assert.throws(() => verifyDatabase({ ...validDatabase(), principal: { tenant_id: 'tenant-customer-zero', profile_verified: 1 } }), /must not claim verified identity/);
  assert.throws(() => verifyDatabase({ ...validDatabase(), ping: 0 }));
});

test('HTTP proof distinguishes liveness from expected identity readiness refusal', () => {
  assert.equal(verifyHttp(validHttp()).readinessStatus, 503);
  assert.throws(() => verifyHttp({ ...validHttp(), readinessStatus: 200 }), /must refuse readiness/);
  assert.throws(() => verifyHttp({ ...validHttp(), readiness: { ...validHttp().readiness, ready: true } }));
  assert.throws(() => verifyHttp({ ...validHttp(), protectedStatus: 200 }), /must reject absent identity configuration/);
  assert.throws(() => verifyHttp({ ...validHttp(), liveness: { service: 'platform', evidence: 'declaration_only' } }));
});

test('cleanup fails on any leftover project resource', () => {
  assert.equal(verifyCleanup({ containers: '', networks: '\n', volumes: '' }).verified, true);
  for (const kind of ['containers', 'networks', 'volumes', 'images']) assert.throws(() => verifyCleanup({ [kind]: 'resource-id' }), /remain after cleanup/);
});

test('cleanup runs after smoke failure and failure is never converted to a pass', async () => {
  let cleaned = false;
  await assert.rejects(withCleanup(async () => { throw new Error('migration failed'); }, async () => { cleaned = true; }), /migration failed/);
  assert.equal(cleaned, true);
  await assert.rejects(withCleanup(async () => {}, async () => { throw new Error('leftover volume'); }), /leftover volume/);
  await assert.rejects(withCleanup(async () => { throw new Error('probe failed'); }, async () => { throw new Error('cleanup failed'); }), error => error instanceof AggregateError && error.errors.length === 2);
});

test('execution is gated to the verified private Bitbucket Linux mapping and owner-selected SHA', () => {
  const sha = 'a'.repeat(40); const env = fixtureRunner(sha);
  assert.equal(assertRunner(env, 'linux', sha).provider, 'bitbucket');
  for (const patch of [{ RUN_DOCKER_SMOKE: '0' }, { GITHUB_ACTIONS: 'true' }, { BITBUCKET_REPO_FULL_NAME: 'fixture-workspace/spineworkspace-live' },
    { BITBUCKET_REPO_UUID: '{99999999-9999-9999-9999-999999999999}' }, { REVIEWED_COMMIT_SHA: 'b'.repeat(40) }, { SMOKE_DOCKER_HOST: 'tcp://remote:2375' }]) {
    assert.throws(() => assertRunner({ ...env, ...patch }, 'linux', sha));
  }
  assert.throws(() => assertRunner(env, 'darwin', sha));
  assert.throws(() => assertRunner(env, 'linux', 'b'.repeat(40)));
  assert.equal(redact('mysql://spine:fixture-secret@database fixture-secret', ['fixture-secret']), 'mysql://spine:[REDACTED]@database [REDACTED]');
});

test('CI runtime is isolated and uses the pinned frozen Node 22 toolchain', () => {
  const compose = read('infra/docker/docker-compose.ci.yml');
  const dockerfile = read('infra/docker/Dockerfile.ci');
  assert.match(compose, /internal: true/);
  // A socket ping can succeed against MySQL's temporary initialization server.
  // Wait for the final TCP listener and actual application-user query instead.
  assert.match(compose, /mysql --protocol=TCP.*SELECT 1/);
  assert.doesNotMatch(compose, /^\s*(ports|env_file|external):/m);
  assert.doesNotMatch(compose, /\$\{(?:AWS|CLOUDFLARE|NETLIFY|ONE_AUTH|CLERK|COMPOSIO|STRIPE|RAZORPAY)/);
  assert.match(dockerfile, /FROM node:22-bookworm-slim/);
  assert.match(dockerfile, /pnpm@9\.15\.9/);
  assert.match(dockerfile, /install --frozen-lockfile --ignore-scripts/);
  assert.match(dockerfile, /USER node/);
});
