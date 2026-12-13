import test from 'node:test';
import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { SOURCE, validateMapping, verifyDestinationMetadata } from '../tools/mirror/config.mjs';
import { verifyPushEvent } from '../tools/mirror/webhook.mjs';
import { MirrorQueue } from '../tools/mirror/queue.mjs';
import { mirrorEvent, verifyRemoteMapping, reviewedPipelineSha256 } from '../tools/mirror/worker.mjs';
import { once } from 'node:events';
import { setTimeout as delay } from 'node:timers/promises';
import { drainQueue, createMirrorServer } from '../tools/mirror/server.mjs';
import { fixtureMapping, fixtureRunner } from '../tools/mirror/testing.mjs';
import { seedRepository } from '../tools/mirror/seed.mjs';
import { assertBitbucketRunner, dockerEndpoint } from '../tools/mirror/assert-bitbucket-runner.mjs';
const secret = 'synthetic-webhook-secret-32-characters-minimum';
const zero = '0'.repeat(40);
const reviewedPipeline = readFileSync(new URL('../bitbucket-pipelines.yml', import.meta.url));
function signed(before, after, patch = {}, deliveryId = 'fixture-delivery-0001') {
  const raw = Buffer.from(JSON.stringify({ repository: { id: SOURCE.id, full_name: SOURCE.fullName, private: true }, ref: 'refs/heads/main', before, after, forced: false, deleted: false, ...patch }));
  const headers = { 'x-hub-signature-256': `sha256=${createHmac('sha256', secret).update(raw).digest('hex')}`, 'x-github-event': 'push', 'x-github-delivery': deliveryId };
  return { raw, headers, event: () => verifyPushEvent(raw, headers, secret, fixtureMapping()) };
}
function localRepositories(t, cleanup = true) {
  const dir = mkdtempSync(join(tmpdir(), 'spine-mirror-test-')); if (cleanup) t.after(() => rmSync(dir, { recursive: true, force: true }));
  const source = join(dir, 'source'); const destination = join(dir, 'destination.git'); mkdirSync(source); mkdirSync(destination);
  const git = (cwd, args) => { const result = spawnSync('git', args, { cwd, encoding: 'utf8', timeout: 10000, env: { PATH: process.env.PATH, HOME: dir, GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: '/dev/null', GIT_AUTHOR_NAME: 'Synthetic fixture', GIT_AUTHOR_EMAIL: 'fixture@example.invalid', GIT_COMMITTER_NAME: 'Synthetic fixture', GIT_COMMITTER_EMAIL: 'fixture@example.invalid' } }); assert.equal(result.status, 0, result.stderr); return result.stdout.trim(); };
  git(source, ['init', '--initial-branch=main', '--template=']); git(destination, ['init', '--bare', '--initial-branch=main', '--template=']);
  const commit = text => { writeFileSync(join(source, 'fixture.md'), text); writeFileSync(join(source, 'bitbucket-pipelines.yml'), reviewedPipeline); git(source, ['add', 'fixture.md', 'bitbucket-pipelines.yml']); git(source, ['commit', '-m', 'Synthetic local revision']); return git(source, ['rev-parse', 'HEAD']); };
  return { dir, source, destination, git, commit, options: { fixture: { localOnly: true, source, destination } } };
}

test('mapping refuses default staging, legacy repository, ambiguous scope and private drift', () => {
  const mapping = fixtureMapping(); const d = mapping.destination;
  assert.throws(() => validateMapping(JSON.parse(readFileSync(new URL('../tools/mirror/mapping.example.json', import.meta.url), 'utf8'))), /not_activated/);
  for (const patch of [{ enabled: false }, { source: { ...mapping.source, fullName: 'SpineInnovTech/spineworkspace-live' } }, { refs: ['refs/tags/v1'] }, { refs: ['refs/heads/../escape'] }, { destination: { ...d, verified: false } }, { destination: { ...d, repository: 'spineworkspace-live' } }, { destination: { ...d, private: false } }, { preSeedRefs: { 'refs/heads/main': 'a'.repeat(40) } }]) assert.throws(() => validateMapping({ ...mapping, ...patch }));
  const body = { uuid: d.repositoryUuid, full_name: d.fullName, is_private: true, workspace: { uuid: d.workspaceUuid, slug: d.workspace }, project: { uuid: d.projectUuid } };
  assert(verifyDestinationMetadata(mapping, body));
  for (const patch of [{ is_private: false }, { uuid: d.workspaceUuid }, { project: { uuid: d.repositoryUuid } }, { workspace: { uuid: d.projectUuid, slug: d.workspace } }]) assert.throws(() => verifyDestinationMetadata(mapping, { ...body, ...patch }));
});

test('webhook authenticates raw bytes and only explicit non-destructive source pushes', () => {
  const fixture = signed(zero, 'a'.repeat(40)); assert.equal(fixture.event().after, 'a'.repeat(40));
  assert.throws(() => verifyPushEvent(Buffer.concat([fixture.raw, Buffer.from(' ')]), fixture.headers, secret, fixtureMapping()), /signature_invalid/);
  for (const patch of [{ forced: true }, { deleted: true }, { ref: 'refs/tags/v1' }, { ref: 'refs/heads/unreviewed' }, { repository: { id: 1490594429, full_name: 'SpineInnovTech/spineworkspace-live', private: true } }, { repository: { id: 1, full_name: SOURCE.fullName, private: true } }, { after: zero }]) assert.throws(() => signed(zero, 'a'.repeat(40), patch).event());
  assert.throws(() => verifyPushEvent(fixture.raw, { ...fixture.headers, 'x-github-event': 'delete' }, secret, fixtureMapping()));
});

test('remote identity verification rejects wrong project and malformed credentials', async () => {
  const mapping = fixtureMapping(); const seen = [];
  await assert.rejects(verifyRemoteMapping(mapping, { githubToken: 'fixture', bitbucketUsername: 'fixture', bitbucketToken: 'fixture' }, async url => {
    seen.push(url); return new Response(JSON.stringify(url.includes('api.github.com') ? { id: SOURCE.id, full_name: SOURCE.fullName, private: true } : { uuid: mapping.destination.repositoryUuid, full_name: mapping.destination.fullName, is_private: true, workspace: { uuid: mapping.destination.workspaceUuid, slug: mapping.destination.workspace }, project: { uuid: mapping.destination.workspaceUuid } }));
  }), /project_uuid_mismatch/);
  assert.equal(seen.length, 2);
  await assert.rejects(verifyRemoteMapping(mapping, { githubToken: 'SYNTHETIC_SECRET\nBROKEN', bitbucketUsername: 'fixture', bitbucketToken: 'fixture' }, async () => { throw new Error('must_not_fetch'); }), error => error.message === 'mirror_credential_format_rejected');
});

test('durable processing mirrors local commits, replays after restart and skips late history', async t => {
  const r = localRepositories(t); const mapping = fixtureMapping(); const first = r.commit('first'); const second = r.commit('second');
  let queue = new MirrorQueue(join(r.dir, 'state'), mapping);
  const e1 = signed(zero, first).event(); queue.enqueue(e1);
  assert.equal((await mirrorEvent(mapping, e1, r.options)).state, 'mirrored');
  queue = new MirrorQueue(join(r.dir, 'state'), mapping);
  assert.deepEqual(await drainQueue(queue, mapping, r.options), { state: 'drained', completed: 1 });
  assert.equal(JSON.parse(readFileSync(queue.file, 'utf8')).deliveries[0].result.state, 'replayed');
  assert.equal(queue.enqueue(e1).duplicate, true);
  assert.throws(() => queue.enqueue({ ...e1, payloadHash: 'f'.repeat(64) }), /payload_conflict/);
  queue.enqueue(signed(first, second, {}, 'fixture-delivery-0002').event());
  assert.equal((await drainQueue(queue, mapping, r.options)).completed, 1);
  queue.enqueue(signed(zero, first, {}, 'fixture-delivery-0003').event()); await drainQueue(queue, mapping, r.options);
  const state = JSON.parse(readFileSync(queue.file, 'utf8'));
  assert.equal(state.deliveries[2].result.state, 'superseded');
  assert(state.deliveries.every(e => e.result.pipelineSha256 === reviewedPipelineSha256));
  assert.equal(r.git(r.destination, ['rev-parse', 'refs/heads/main']), second);
  assert.equal(r.git(r.destination, ['for-each-ref', '--format=%(refname)']), 'refs/heads/main');
  assert(state.deliveries.every(e => !('raw' in e) && e.status === 'complete'));
  assert(state.deliveries.flatMap(e => e.result.commands).filter(c => c.command[1] === 'push').every(c => c.command.length === 5 && !c.command.some(arg => arg.startsWith('+') || ['--force', '--mirror', '--delete', '--tags'].includes(arg))));
});

test('divergent destination is held without overwrite, deletion or reverse synchronization', async t => {
  const r = localRepositories(t); const mapping = fixtureMapping(); const first = r.commit('first');
  await mirrorEvent(mapping, signed(zero, first).event(), r.options);
  const side = join(r.dir, 'side'); r.git(r.dir, ['clone', '--no-hardlinks', r.destination, side]);
  writeFileSync(join(side, 'unexpected.md'), 'destination-only'); r.git(side, ['add', 'unexpected.md']); r.git(side, ['commit', '-m', 'Synthetic divergent destination']); r.git(side, ['push', r.destination, 'HEAD:refs/heads/main']);
  const divergent = r.git(side, ['rev-parse', 'HEAD']); const second = r.commit('second');
  const queue = new MirrorQueue(join(r.dir, 'state'), mapping); queue.enqueue(signed(first, second).event());
  assert.equal((await drainQueue(queue, mapping, r.options)).state, 'held');
  assert.equal(r.git(r.destination, ['rev-parse', 'refs/heads/main']), divergent);
  assert.equal(r.git(r.source, ['rev-parse', 'HEAD']), second);
  assert.equal(JSON.parse(readFileSync(queue.file, 'utf8')).deliveries[0].status, 'held');
});

test('non-ancestor source event is rejected and mapping changes cannot reuse a queue', async t => {
  const r = localRepositories(t); const mapping = fixtureMapping(); const first = r.commit('first');
  r.git(r.source, ['switch', '--orphan', 'fixture-other']); const unrelated = r.commit('other'); r.git(r.source, ['switch', 'main']);
  await assert.rejects(mirrorEvent(mapping, signed(unrelated, first).event(), r.options), /source_non_fast_forward_rejected|ancestry_unavailable/);
  assert.equal(r.git(r.destination, ['for-each-ref', '--format=%(refname)']), '');
  const directory = join(r.dir, 'state'); const queue = new MirrorQueue(directory, mapping); queue.enqueue(signed(zero, first).event());
  const changed = fixtureMapping(); changed.destination.reviewReference = 'different-reviewed-mapping';
  assert.throws(() => new MirrorQueue(directory, changed).next(), /queue_mapping_changed/);
  writeFileSync(join(directory, 'worker.lock'), 'synthetic interrupted worker');
  assert.equal((await drainQueue(queue, mapping, r.options)).state, 'locked');
});

test('Git subprocess failures never persist credential-like error text', async t => {
  const r = localRepositories(t); const mapping = fixtureMapping(); const first = r.commit('first');
  const queue = new MirrorQueue(join(r.dir, 'state'), mapping); queue.enqueue(signed(zero, first).event());
  const secretMarker = 'SYNTHETIC_SECRET_CANARY'; const wrapper = join(r.dir, 'failing-git.cjs');
  writeFileSync(wrapper, `#!${process.execPath}\nprocess.stderr.write('${secretMarker}');process.exit(1);\n`, { mode: 0o700 });
  assert.equal((await drainQueue(queue, mapping, { fixture: { ...r.options.fixture, gitExecutable: wrapper } })).state, 'held');
  const raw = readFileSync(queue.file, 'utf8'); assert(!raw.includes(secretMarker)); assert(raw.includes('mirror_processing_failed'));
});

test('Bitbucket runner binds exact source SHA and mapping without GitHub impersonation', () => {
  const sha = 'a'.repeat(40); const env = fixtureRunner(sha);
  const proof = assertBitbucketRunner(env, 'linux', sha); assert.equal(proof.initialSourceRepositoryId, SOURCE.id); assert.match(proof.runUrl, /bitbucket.org/);
  for (const patch of [{ RUN_MIRROR_CI: '0' }, { BITBUCKET_PROJECT_UUID: env.BITBUCKET_REPO_UUID }, { BITBUCKET_REPO_UUID: env.BITBUCKET_PROJECT_UUID }, { BITBUCKET_BRANCH: 'other' }, { BITBUCKET_TAG: 'v1' }, { GITHUB_ACTIONS: 'true' }, { REVIEWED_COMMIT_SHA: 'b'.repeat(40) }]) assert.throws(() => assertBitbucketRunner({ ...env, ...patch }, 'linux', sha));
  assert.throws(() => dockerEndpoint({ SMOKE_DOCKER_HOST: 'tcp://remote.example:2375' }));
  assert.throws(() => dockerEndpoint({ ...env, DOCKER_HOST: 'tcp://remote.example:2375' }));
});

test('real loopback webhook acknowledges durable events, drains on startup and handles replay', async t => {
  const r = localRepositories(t); const mapping = fixtureMapping(); const first = r.commit('startup');
  const stateDirectory = join(r.dir, 'state'); const queue = new MirrorQueue(stateDirectory, mapping);
  queue.enqueue(signed(zero, first).event());
  const saved = process.env.RUN_ONE_WAY_MIRROR; process.env.RUN_ONE_WAY_MIRROR = '1';
  t.after(() => { if (saved === undefined) delete process.env.RUN_ONE_WAY_MIRROR; else process.env.RUN_ONE_WAY_MIRROR = saved; });
  const server = createMirrorServer({ mapping, stateDirectory, secret, fixture: r.options.fixture, port: 0 });
  t.after(async () => { server.closeAllConnections(); await server.shutdown(); });
  await once(server, 'listening');
  const waitFor = async predicate => { for (let n = 0; n < 100; n++) { if (predicate()) return; await delay(20); } throw new Error('local_event_processing_timeout'); };
  await waitFor(() => JSON.parse(readFileSync(queue.file, 'utf8')).deliveries[0].status === 'complete');
  assert.equal(r.git(r.destination, ['rev-parse', 'refs/heads/main']), first);
  const second = r.commit('event-driven'); const fixture = signed(first, second, {}, 'fixture-http-event-0002');
  const url = `http://127.0.0.1:${server.address().port}/events/github`;
  const response = await fetch(url, { method: 'POST', headers: fixture.headers, body: fixture.raw });
  assert.equal(response.status, 202); assert.equal((await response.json()).duplicate, false);
  await waitFor(() => JSON.parse(readFileSync(queue.file, 'utf8')).deliveries[1].status === 'complete');
  assert.equal(r.git(r.destination, ['rev-parse', 'refs/heads/main']), second);
  const replay = await fetch(url, { method: 'POST', headers: fixture.headers, body: fixture.raw });
  assert.equal(replay.status, 202); assert.equal((await replay.json()).duplicate, true);
  assert.equal((await fetch(url, { method: 'POST', body: fixture.raw })).status, 400);
});

test('held delivery recovery requires exact SHA and an explicit owner review', async t => {
  const r = localRepositories(t); const mapping = fixtureMapping(); const first = r.commit('retry');
  const queue = new MirrorQueue(join(r.dir, 'state'), mapping); const event = signed(zero, first).event(); queue.enqueue(event);
  queue.finish(event.deliveryId, { state: 'held', reason: 'mirror_processing_failed' }, true);
  assert.throws(() => queue.retryHeld(event.deliveryId, 'a'.repeat(40), 'owner-review-fixture'));
  assert.throws(() => queue.retryHeld(event.deliveryId, first, ''));
  queue.retryHeld(event.deliveryId, first, 'owner-review-fixture');
  assert.equal((await drainQueue(queue, mapping, r.options)).state, 'drained');
  const saved = JSON.parse(readFileSync(queue.file, 'utf8')).deliveries[0];
  assert.equal(saved.attempts, 2); assert.equal(saved.recoveryReviews[0].reviewReference, 'owner-review-fixture');
  assert.equal(r.git(r.destination, ['rev-parse', 'refs/heads/main']), first);
});

test('ingress acknowledges while a real local Git child is running', async t => {
  const r = localRepositories(t, false); const mapping = fixtureMapping(); const first = r.commit('one'); const second = r.commit('two');
  const stateDirectory = join(r.dir, 'state'); const running = join(r.dir, 'child-running'); const release = join(r.dir, 'child-release');
  const wrapper = join(r.dir, 'fixture-git.cjs');
  writeFileSync(wrapper, `#!${process.execPath}\nconst fs=require('node:fs'); const {spawnSync}=require('node:child_process');\n(async()=>{if(process.argv[2]==='fetch'){fs.writeFileSync(${JSON.stringify(running)},String(process.pid));const deadline=Date.now()+5000;while(!fs.existsSync(${JSON.stringify(release)})){if(Date.now()>deadline)process.exit(98);await new Promise(r=>setTimeout(r,10));}}const child=spawnSync('git',process.argv.slice(2),{stdio:'inherit'});process.exit(child.status??1);})().catch(()=>process.exit(99));\n`, { mode: 0o700 });
  const saved = process.env.RUN_ONE_WAY_MIRROR; process.env.RUN_ONE_WAY_MIRROR = '1';
  t.after(() => { if (saved === undefined) delete process.env.RUN_ONE_WAY_MIRROR; else process.env.RUN_ONE_WAY_MIRROR = saved; });
  const server = createMirrorServer({ mapping, stateDirectory, secret, fixture: { ...r.options.fixture, gitExecutable: wrapper }, port: 0 });
  t.after(async () => { writeFileSync(release, 'release'); server.closeAllConnections(); await server.shutdown(); rmSync(r.dir, { recursive: true, force: true }); });
  await once(server, 'listening'); const url = `http://127.0.0.1:${server.address().port}/events/github`;
  const firstEvent = signed(zero, first); const secondEvent = signed(first, second, {}, 'fixture-concurrent-0002');
  assert.equal((await fetch(url, { method: 'POST', headers: firstEvent.headers, body: firstEvent.raw, signal: AbortSignal.timeout(2000) })).status, 202);
  for (let n = 0; !existsSync(running) && n < 100; n++) await delay(10);
  assert(existsSync(running)); const childPid = Number(readFileSync(running, 'utf8')); process.kill(childPid, 0);
  assert.equal((await fetch(url, { method: 'POST', headers: secondEvent.headers, body: secondEvent.raw, signal: AbortSignal.timeout(2000) })).status, 202);
  process.kill(childPid, 0); assert(!existsSync(release));
  const state = JSON.parse(readFileSync(join(stateDirectory, 'queue.json'), 'utf8'));
  assert.equal(state.deliveries.length, 2); assert(state.deliveries.every(e => e.status === 'queued'));
  writeFileSync(release, 'release'); await server.shutdown();
  assert.equal(r.git(r.destination, ['rev-parse', 'refs/heads/main']), second);
});

for (const variant of ['missing', 'legacy', 'modified']) {
  test(`initial seed rejects ${variant} pipeline without changing destination`, async t => {
    const r = localRepositories(t); const mapping = { ...fixtureMapping(), phase: 'initial-seed' }; const approved = r.commit('reviewed source');
    const seed = sha => seedRepository(mapping, { sha, ref: 'refs/heads/main', reviewReference: 'owner-reviewed-fixture' }, r.options);
    await seed(approved);
    if (variant === 'missing') r.git(r.source, ['rm', 'bitbucket-pipelines.yml']);
    else {
      const content = variant === 'legacy' ? 'pipelines:\n  custom:\n    mirror-github:\n      - step:\n          script: [git merge --allow-unrelated-histories -s ours, git push github main]\n    buildx-cloud:\n      - step:\n          script: [docker buildx build --push .]\n' : Buffer.concat([reviewedPipeline, Buffer.from('\n# unreviewed pipeline change\n')]);
      writeFileSync(join(r.source, 'bitbucket-pipelines.yml'), content); r.git(r.source, ['add', 'bitbucket-pipelines.yml']);
    }
    r.git(r.source, ['commit', '-m', 'Synthetic unreviewed pipeline']); const after = r.git(r.source, ['rev-parse', 'HEAD']);
    await assert.rejects(seed(after), /reviewed_pipeline_/);
    assert.equal(r.git(r.destination, ['rev-parse', 'refs/heads/main']), approved);
    assert.equal(r.git(r.source, ['rev-parse', 'HEAD']), after);
  });
}

test('owner seed permits only empty destination or exact single-ref replay', async t => {
  const r = localRepositories(t); const mapping = { ...fixtureMapping(), phase: 'initial-seed' }; const first = r.commit('first');
  const seed = sha => seedRepository(mapping, { sha, ref: 'refs/heads/main', reviewReference: 'owner-reviewed-fixture' }, r.options);
  const result = await seed(first); assert.equal(result.operation, 'owner_initial_seed'); assert.equal(result.pipelineSha256, reviewedPipelineSha256);
  assert.equal((await seed(first)).state, 'replayed');
  const next = r.commit('later commit'); await assert.rejects(seed(next), /seed_destination_not_empty_or_exact_replay/);
  assert.equal(r.git(r.destination, ['rev-parse', 'refs/heads/main']), first);
  r.git(r.destination, ['tag', 'unexpected-fixture-tag', first]);
  await assert.rejects(seed(first), /seed_destination_not_empty_or_exact_replay/);
  assert.equal(r.git(r.destination, ['rev-parse', 'refs/tags/unexpected-fixture-tag']), first);
});

test('owner seed with reviewed baseline accepts exact non-empty destination and rejects drift', async t => {
  const r = localRepositories(t); const mapping = { ...fixtureMapping(), phase: 'initial-seed', refs: ['refs/heads/main', 'refs/heads/review/seed'] }; delete mapping.cutover;
  const first = r.commit('first');
  await seedRepository(mapping, { sha: first, ref: 'refs/heads/main', reviewReference: 'owner-reviewed-fixture' }, r.options);
  const side = join(r.dir, 'side'); r.git(r.dir, ['clone', '--no-hardlinks', r.destination, side]);
  writeFileSync(join(side, 'baseline.md'), 'baseline'); r.git(side, ['add', 'baseline.md']); r.git(side, ['commit', '-m', 'Synthetic destination baseline ref']); r.git(side, ['push', r.destination, 'HEAD:refs/heads/baseline-side']);
  const baselineSide = r.git(side, ['rev-parse', 'HEAD']);
  const baseline = { ...mapping, preSeedRefs: { 'refs/heads/main': first, 'refs/heads/baseline-side': baselineSide } };
  const second = r.commit('second');
  r.git(r.source, ['branch', 'review/seed', second]);
  const seed = sha => seedRepository(baseline, { sha, ref: 'refs/heads/review/seed', reviewReference: 'owner-reviewed-fixture' }, r.options);
  const result = await seed(second);
  assert.equal(result.state, 'mirrored');
  assert.equal(r.git(r.destination, ['rev-parse', 'refs/heads/review/seed']), second);
  assert.equal(r.git(r.destination, ['rev-parse', 'refs/heads/main']), first);
  assert.equal(r.git(r.destination, ['rev-parse', 'refs/heads/baseline-side']), baselineSide);
  const pinnedAncestor = { ...baseline, preSeedRefs: { ...baseline.preSeedRefs, 'refs/heads/review/seed': second } };
  const third = r.commit('third');
  r.git(r.source, ['branch', '-f', 'review/seed', third]);
  const fastForward = await seedRepository(pinnedAncestor, { sha: third, ref: 'refs/heads/review/seed', reviewReference: 'owner-reviewed-fixture' }, r.options);
  assert.equal(fastForward.state, 'mirrored');
  assert.equal(r.git(r.destination, ['rev-parse', 'refs/heads/review/seed']), third);
  writeFileSync(join(side, 'drift.md'), 'drift'); r.git(side, ['add', 'drift.md']); r.git(side, ['commit', '-m', 'Synthetic baseline drift']); r.git(side, ['push', r.destination, 'HEAD:refs/heads/main']);
  const fourth = r.commit('fourth');
  r.git(r.source, ['branch', '-f', 'review/seed', fourth]);
  await assert.rejects(seed(fourth), /seed_destination_baseline_mismatch/);
  const conflicting = { ...baseline, preSeedRefs: { ...baseline.preSeedRefs, 'refs/heads/review/seed': first } };
  await assert.rejects(seedRepository(conflicting, { sha: second, ref: 'refs/heads/review/seed', reviewReference: 'owner-reviewed-fixture' }, r.options), /seed_destination_baseline_mismatch/);
});

test('continuous receiver is closed; seed CI precedes primary acceptance and later Bitbucket commits need no GitHub lookup', async () => {
  assert.throws(() => createMirrorServer({ mapping: fixtureMapping(), secret }), /continuous_mirroring_disabled/);
  await assert.rejects(mirrorEvent(fixtureMapping(), { before: zero, after: 'a'.repeat(40), ref: 'refs/heads/main' }), /continuous_mirroring_disabled/);
  const env = fixtureRunner('a'.repeat(40)); const verification = fixtureMapping();
  verification.phase = 'seed-verification'; verification.seed = { sha: env.BITBUCKET_COMMIT, ref: 'refs/heads/main', reviewReference: 'owner-reviewed-seed' }; delete verification.cutover;
  const verified = { ...env, SPINE_MIRROR_MAPPING_JSON: JSON.stringify(verification) };
  const preCutover = assertBitbucketRunner(verified, 'linux', env.BITBUCKET_COMMIT);
  assert.equal(preCutover.phase, 'seed-verification'); assert.equal(preCutover.primaryRepository, null);
  assert.throws(() => assertBitbucketRunner({ ...verified, BITBUCKET_COMMIT: 'b'.repeat(40), REVIEWED_COMMIT_SHA: 'b'.repeat(40) }, 'linux', 'b'.repeat(40)), /exact reviewed seed SHA/);
  assert.throws(() => validateMapping({ ...fixtureMapping(), cutover: undefined }), /owner_cutover_acceptance_required/);
  const primary = assertBitbucketRunner({ ...env, BITBUCKET_COMMIT: 'b'.repeat(40), REVIEWED_COMMIT_SHA: 'b'.repeat(40) }, 'linux', 'b'.repeat(40));
  assert.equal(primary.phase, 'bitbucket-primary'); assert.equal(primary.sha, 'b'.repeat(40));
});

test('production continuous CLIs refuse startup even when the old activation flag is set', () => {
  for (const module of ['server.mjs', 'retry.mjs']) {
    const result = spawnSync(process.execPath, [new URL(`../tools/mirror/${module}`, import.meta.url).pathname], { env: { PATH: process.env.PATH, RUN_ONE_WAY_MIRROR: '1' }, encoding: 'utf8', timeout: 2000 });
    assert.equal(result.status, 1); assert.match(result.stderr, /continuous_mirroring_disabled/);
  }
});
