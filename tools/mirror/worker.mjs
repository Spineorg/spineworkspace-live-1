import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtempSync, mkdirSync, readFileSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, isAbsolute } from 'node:path';
import { SOURCE, SHA, digest, validateMapping, verifyDestinationMetadata } from './config.mjs';

// Pin once when this reviewed service module starts. No event, mapping, environment
// or fixture argument can choose a different pipeline policy.
export const reviewedPipelineSha256 = digest(readFileSync(new URL('../../bitbucket-pipelines.yml', import.meta.url)));

function validateCredentials(credentials) {
  for (const key of ['githubToken', 'bitbucketToken']) assert(typeof credentials[key] === 'string' && /^[A-Za-z0-9_~.+/=-]{1,4096}$/.test(credentials[key]), 'mirror_credential_format_rejected');
  assert(typeof credentials.bitbucketUsername === 'string' && /^[a-zA-Z0-9_.@+-]+$/.test(credentials.bitbucketUsername), 'destination_credential_username_required');
}
function gitEnvironment(credentials, home, fixture) {
  const env = { PATH: process.env.PATH, HOME: home, LANG: 'C', GIT_TERMINAL_PROMPT: '0', GIT_ASKPASS: '/bin/false', GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: '/dev/null' };
  const entries = [['core.hooksPath', '/dev/null'], ['protocol.file.allow', fixture ? 'always' : 'never'], ['http.followRedirects', 'false'], ['fetch.prune', 'false']];
  if (!fixture) {
    validateCredentials(credentials);
    assert(typeof credentials.githubToken === 'string' && credentials.githubToken.length > 0, 'source_read_credential_required');
    assert(typeof credentials.bitbucketToken === 'string' && credentials.bitbucketToken.length > 0, 'destination_write_credential_required');
    assert(typeof credentials.bitbucketUsername === 'string' && /^[a-zA-Z0-9_.@+-]+$/.test(credentials.bitbucketUsername), 'destination_credential_username_required');
    entries.push(['http.https://github.com/.extraheader', `Authorization: Basic ${Buffer.from(`x-access-token:${credentials.githubToken}`).toString('base64')}`]);
    entries.push(['http.https://bitbucket.org/.extraheader', `Authorization: Basic ${Buffer.from(`${credentials.bitbucketUsername}:${credentials.bitbucketToken}`).toString('base64')}`]);
  }
  env.GIT_CONFIG_COUNT = String(entries.length);
  entries.forEach(([key, value], i) => { env[`GIT_CONFIG_KEY_${i}`] = key; env[`GIT_CONFIG_VALUE_${i}`] = value; });
  return env;
}
async function metadata(url, authorization, fetchImpl) {
  const response = await fetchImpl(url, { headers: { authorization, accept: 'application/json' }, redirect: 'error', signal: AbortSignal.timeout(15000) });
  assert.equal(response.status, 200, 'repository_metadata_unavailable');
  const body = await response.text(); assert(body.length <= 256 * 1024, 'repository_metadata_oversized'); return JSON.parse(body);
}
export async function verifyRemoteMapping(mapping, credentials, fetchImpl = fetch) {
  const m = validateMapping(mapping); validateCredentials(credentials);
  const source = await metadata(`https://api.github.com/repos/${SOURCE.fullName}`, `Bearer ${credentials.githubToken}`, fetchImpl);
  assert.equal(source.id, SOURCE.id, 'source_repository_id_changed');
  assert.equal(source.full_name, SOURCE.fullName, 'source_repository_changed');
  assert.equal(source.private, true, 'private_source_required');
  const authorization = `Basic ${Buffer.from(`${credentials.bitbucketUsername}:${credentials.bitbucketToken}`).toString('base64')}`;
  verifyDestinationMetadata(m, await metadata(`https://api.bitbucket.org/2.0/repositories/${m.destination.fullName}`, authorization, fetchImpl));
}
export async function mirrorEvent(mapping, event, { credentials = {}, fetchImpl = fetch, fixture, ownerSeed = false } = {}) {
  const m = validateMapping(mapping);
  assert(fixture?.localOnly === true || ownerSeed === true, 'continuous_mirroring_disabled');
  if (ownerSeed) assert.equal(m.phase, 'initial-seed', 'initial_seed_phase_required');
  assert(m.refs.includes(event.ref), 'event_ref_not_allowlisted');
  assert.match(event.before ?? '', SHA); assert.match(event.after ?? '', SHA); assert.notEqual(event.after, '0'.repeat(40));
  let source = SOURCE.url; let destination = m.destination.url;
  // Test injection is a server-owned function argument, never an environment or webhook field.
  if (fixture) {
    assert.equal(fixture.localOnly, true, 'fixture_local_only_required');
    assert(isAbsolute(fixture.source) && isAbsolute(fixture.destination), 'fixture_absolute_paths_required');
    source = realpathSync(fixture.source); destination = realpathSync(fixture.destination);
    assert.notEqual(source, destination, 'fixture_source_destination_must_differ');
  }
  const temp = mkdtempSync(join(tmpdir(), 'spine-mirror-')); const home = join(temp, 'home'); mkdirSync(home, { mode: 0o700 });
  const commands = []; const env = gitEnvironment(credentials, home, fixture);
  const git = async (args, allowFailure = false) => {
    const result = await new Promise((resolveResult, reject) => {
      const child = spawn(fixture?.gitExecutable ?? 'git', args, { cwd: temp, env, detached: true, stdio: ['ignore', 'pipe', 'pipe'] });
      const chunks = []; let bytes = 0; let killed = false;
      const stop = () => { killed = true; try { process.kill(-child.pid, 'SIGKILL'); } catch {} };
      const timer = setTimeout(stop, 90000);
      child.stdout.on('data', chunk => { bytes += chunk.length; if (bytes > 8 * 1024 * 1024) stop(); else chunks.push(chunk); });
      child.stderr.on('data', chunk => { bytes += chunk.length; if (bytes > 8 * 1024 * 1024) stop(); });
      child.once('error', () => { clearTimeout(timer); reject(new Error('git_spawn_failed')); });
      child.once('close', (status, signal) => { clearTimeout(timer); const rawOutput = Buffer.concat(chunks); resolveResult({ status: killed ? null : status, signal, rawOutput, output: rawOutput.toString('utf8').trim() }); });
    });
    commands.push({ command: ['git', ...args], status: result.status, signal: result.signal });
    if (!allowFailure) assert.equal(result.status, 0, `git_${args[0]}_failed`);
    return result;
  };
  const destinationRefSet = async () => {
    const refs = (await git(['ls-remote', '--refs', destination])).output;
    return new Set(refs.split('\n').map(line => line.trim()).filter(line => line && !line.endsWith('\tHEAD')));
  };
  const assertSeedRefs = async allowEmpty => {
    const actual = await destinationRefSet();
    const baseline = m.preSeedRefs ?? {};
    if (Object.keys(baseline).length > 0) {
      const expected = new Set(Object.entries(baseline).map(([ref, sha]) => `${sha}\t${ref}`));
      if (!allowEmpty) {
        if (baseline[event.ref] !== undefined) expected.delete(`${baseline[event.ref]}\t${event.ref}`);
        expected.add(`${event.after}\t${event.ref}`);
      }
      assert.equal(actual.size, expected.size, 'seed_destination_baseline_mismatch');
      for (const line of expected) assert(actual.has(line), 'seed_destination_baseline_mismatch');
      return;
    }
    const refs = [...actual].join('\n');
    assert((allowEmpty && refs === '') || refs === `${event.after}\t${event.ref}`, 'seed_destination_not_empty_or_exact_replay');
  };
  const ancestor = async (before, after) => { const r = await git(['merge-base', '--is-ancestor', before, after], true); assert([0, 1].includes(r.status), 'ancestry_unavailable'); return r.status === 0; };

  try {
    await git(['init', '--bare', '--template=', '.']);
    if (!fixture) await verifyRemoteMapping(m, credentials, fetchImpl);
    await git(['fetch', '--no-tags', '--no-recurse-submodules', source, `${event.ref}:refs/mirror/source`]);
    const head = (await git(['rev-parse', 'refs/mirror/source'])).output;
    assert(await ancestor(event.after, head), 'event_no_longer_in_source_history');
    if (event.before !== '0'.repeat(40)) assert(await ancestor(event.before, event.after), 'source_non_fast_forward_rejected');
    const pipelineEntry = (await git(['ls-tree', event.after, '--', 'bitbucket-pipelines.yml'])).output;
    assert(/^100(?:644|755) blob [a-f0-9]{40}\tbitbucket-pipelines\.yml$/.test(pipelineEntry), 'reviewed_pipeline_missing_or_not_regular');
    const pipeline = await git(['show', `${event.after}:bitbucket-pipelines.yml`]);
    assert.equal(digest(pipeline.rawOutput), reviewedPipelineSha256, 'reviewed_pipeline_mismatch');
    if (ownerSeed) await assertSeedRefs(true);
    const advertised = (await git(['ls-remote', '--heads', destination, event.ref])).output;
    let previous = null;
    if (advertised) {
      const rows = advertised.split('\n'); assert.equal(rows.length, 1, 'ambiguous_destination_ref');
      const [sha, ref] = rows[0].split(/\s+/); assert.equal(ref, event.ref); assert.match(sha, SHA); previous = sha;
      await git(['fetch', '--no-tags', '--no-recurse-submodules', destination, `${event.ref}:refs/mirror/destination`]);
      assert.equal((await git(['rev-parse', 'refs/mirror/destination'])).output, previous, 'destination_changed_during_read');
      assert(await ancestor(previous, head), 'destination_outside_source_history');
      if (previous === event.after || await ancestor(event.after, previous)) {
        if (ownerSeed) await assertSeedRefs(false);
        return { state: previous === event.after ? 'replayed' : 'superseded', sha: event.after, destinationSha: previous, pipelineSha256: reviewedPipelineSha256, commands };
      }
      assert(await ancestor(previous, event.after), 'destination_non_fast_forward_rejected');
    }
    if (!fixture) await verifyRemoteMapping(m, credentials, fetchImpl);
    // Exact branch-only ordinary push: no --mirror, force, tags, delete or reverse path.
    await git(['push', '--porcelain', destination, `${event.after}:${event.ref}`]);
    const readback = (await git(['ls-remote', '--heads', destination, event.ref])).output;
    assert.equal(readback.split(/\s+/)[0], event.after, 'destination_readback_mismatch');
    if (ownerSeed) await assertSeedRefs(false);
    return { state: 'mirrored', sha: event.after, previousSha: previous, destinationSha: event.after, pipelineSha256: reviewedPipelineSha256, commands };
  } finally { rmSync(temp, { recursive: true, force: true }); }
}
