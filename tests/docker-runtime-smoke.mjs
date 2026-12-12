// Execute only on the authorized repository's Linux GitHub Actions runner.
// Unit tests and static contract checks never count as this Docker proof.
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { resolve, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { spawnSync } from 'node:child_process';
import { verifyCleanup, withCleanup } from '../tools/ci/docker-smoke-validation.mjs';

const root = fileURLToPath(new URL('..', import.meta.url));
const repository = 'SpineInnovTech/spineworkspace-live-1';
export function redact(text, secrets) {
  return secrets.reduce((result, secret) => result.split(secret).join('[REDACTED]'), String(text ?? ''));
}
export function assertRunner(env, platform, sha) {
  assert.equal(env.RUN_DOCKER_SMOKE, '1', 'Set RUN_DOCKER_SMOKE=1 explicitly');
  assert.equal(env.GITHUB_ACTIONS, 'true', 'Docker proof requires GitHub Actions');
  assert.equal(env.GITHUB_REPOSITORY, repository, 'Wrong repository');
  assert.equal(platform, 'linux', 'Docker proof requires a Linux runner');
  assert.match(sha, /^[a-f0-9]{40}$/);
  assert.equal(env.SMOKE_EXPECTED_SHA || env.GITHUB_SHA, sha, 'Checked-out HEAD must equal the selected GitHub SHA');
  assert.match(env.GITHUB_RUN_ID ?? '', /^\d+$/);
  assert.match(env.GITHUB_RUN_ATTEMPT ?? '', /^\d+$/);
}
function jsonLine(output, predicate) {
  for (const line of output.trim().split('\n').reverse()) {
    try { const value = JSON.parse(line); if (predicate(value)) return value; } catch {}
  }
  throw new Error('Expected structured proof was absent from successful command output');
}

export async function runSmoke() {
  const shaResult = spawnSync('git', ['rev-parse', 'HEAD'], { cwd: root, encoding: 'utf8' });
  assert.equal(shaResult.status, 0, 'Cannot resolve checked-out commit');
  const sha = shaResult.stdout.trim();
  assertRunner(process.env, process.platform, sha);
  assert(existsSync(resolve(root, 'pnpm-lock.yaml')), 'Frozen lockfile is required');
  const evidenceDir = resolve(root, 'test-results/docker-smoke');
  mkdirSync(evidenceDir, { recursive: true });
  const temp = mkdtempSync(join(tmpdir(), 'spine-smoke-'));
  const project = `spine-ci-${process.env.GITHUB_RUN_ID}-${process.env.GITHUB_RUN_ATTEMPT}-${randomBytes(4).toString('hex')}`;
  const image = `${project}:smoke`;
  const secrets = [randomBytes(24).toString('hex'), randomBytes(24).toString('hex')];
  const fixtureFile = join(temp, 'fixture.env');
  writeFileSync(fixtureFile, `SMOKE_IMAGE=${image}\nSMOKE_SHA=${sha}\nSMOKE_ROOT_PASSWORD=${secrets[0]}\nSMOKE_DB_PASSWORD=${secrets[1]}\n`, { mode: 0o600 });
  const evidence = {
    result: 'failed', repository, sha, eventSha: process.env.GITHUB_SHA, expectedSha: process.env.SMOKE_EXPECTED_SHA || process.env.GITHUB_SHA, startedAt: new Date().toISOString(),
    runId: process.env.GITHUB_RUN_ID, runAttempt: process.env.GITHUB_RUN_ATTEMPT,
    jobName: process.env.GITHUB_JOB ?? null,
    runUrl: `https://github.com/${repository}/actions/runs/${process.env.GITHUB_RUN_ID}`,
    runnerOS: process.env.RUNNER_OS ?? process.platform,
    project, commands: [], migration: null, proof: null, cleanup: { verified: false },
    scope: 'Ephemeral MySQL migrations and Platform process smoke; expected identity-readiness refusal. No live provider, OAuth, cross-host or deployment proof.',
  };
  const saveEvidence = () => writeFileSync(join(evidenceDir, 'evidence.json'), `${JSON.stringify(evidence, null, 2)}\n`);
  saveEvidence();
  // Leave at least seven minutes of a 35-minute job for cleanup and upload.
  const workDeadline = Date.now() + 28 * 60_000;
  let cleanupPhase = false;
  const dockerEnv = { ...process.env };
  for (const name of ['DOCKER_HOST', 'DOCKER_CONTEXT', 'DOCKER_TLS', 'DOCKER_TLS_VERIFY', 'DOCKER_CERT_PATH']) delete dockerEnv[name];
  const docker = (args, { allowFailure = false, timeout = 30_000 } = {}) => {
    const fullArgs = ['--host=unix:///var/run/docker.sock', ...args];
    if (!cleanupPhase) {
      const remaining = workDeadline - Date.now();
      if (remaining <= 0) throw new Error('Docker smoke work budget exhausted; cleanup is still required');
      timeout = Math.min(timeout, remaining);
    }
    const result = spawnSync('docker', fullArgs, { cwd: root, env: dockerEnv, encoding: 'utf8', timeout, maxBuffer: 64 * 1024 * 1024 });
    const status = result.status ?? 1;
    const entry = { command: ['docker', ...fullArgs.map(arg => arg === fixtureFile ? '<ephemeral-fixture.env>' : arg)], status, signal: result.signal ?? null, error: result.error ? redact(result.error.message, secrets) : null };
    evidence.commands.push(entry);
    const output = redact(`${result.stdout ?? ''}${result.stderr ?? ''}${result.error ? `\n${result.error.message}\n` : ''}`, secrets);
    entry.log = `${String(evidence.commands.length).padStart(2, '0')}.log`;
    writeFileSync(join(evidenceDir, entry.log), output);
    saveEvidence();
    console.log(`[docker-smoke] ${entry.command.join(' ')} => ${status}`);
    if (status !== 0 && !allowFailure) throw new Error(`Docker command failed (${status}): ${entry.command.join(' ')}; see ${entry.log}`);
    return { status, stdout: redact(result.stdout, secrets), stderr: redact(result.stderr, secrets) };
  };
  const composeArgs = ['compose', '--project-name', project, '--env-file', fixtureFile, '-f', 'infra/docker/docker-compose.ci.yml'];
  const compose = (args, options) => docker([...composeArgs, ...args], options);
  try {
    await withCleanup(async () => {
      docker(['version']);
      docker(['compose', 'version']);
      compose(['config', '--quiet']);
      compose(['build', '--pull', 'platform'], { timeout: 1_200_000 });
      docker(['image', 'inspect', '--format', '{{.Id}}', image]);
      compose(['up', '--detach', '--wait', '--wait-timeout', '180', 'database'], { timeout: 240_000 });
      docker(['image', 'inspect', '--format', '{{json .Id}} {{json .RepoDigests}}', 'mysql:8.4']);
      const migration = compose(['run', '--rm', '--no-deps', 'migrate'], { timeout: 120_000 });
      evidence.migration = jsonLine(migration.stdout, value => value.migrated === true && value.profile === 'customer_zero');
      compose(['up', '--detach', '--no-deps', '--wait', '--wait-timeout', '120', 'platform'], { timeout: 180_000 });
      const probe = compose(['run', '--rm', '--no-deps', 'probe'], { timeout: 60_000 });
      evidence.proof = jsonLine(probe.stdout, value => value.type === 'docker-smoke-proof');
    }, async () => {
      cleanupPhase = true;
      compose(['ps', '--all', '--format', 'json'], { allowFailure: true, timeout: 30_000 });
      compose(['logs', '--no-color', '--tail=200'], { allowFailure: true, timeout: 30_000 });
      const down = compose(['down', '--volumes', '--remove-orphans', '--timeout', '10'], { allowFailure: true, timeout: 60_000 });
      docker(['image', 'rm', image], { allowFailure: true, timeout: 30_000 });
      const resources = {};
      for (const [kind, args] of Object.entries({
        containers: ['ps', '--all', '--quiet'],
        networks: ['network', 'ls', '--quiet'],
        volumes: ['volume', 'ls', '--quiet'],
      })) {
        resources[kind] = docker([...args, '--filter', `label=com.docker.compose.project=${project}`], { timeout: 30_000 }).stdout;
      }
      resources.images = docker(['image', 'ls', '--quiet', image], { timeout: 30_000 }).stdout;
      evidence.cleanup = { ...verifyCleanup(resources), composeDownStatus: down.status, imageScope: 'Unique CI application image only; shared MySQL and build cache remain on the ephemeral runner.' };
      assert.equal(down.status, 0, 'Compose cleanup returned a failure');
    });
    evidence.result = 'verified';
  } catch (error) {
    evidence.failure = redact(error instanceof AggregateError ? error.errors.map(item => item.message).join('; ') : error.message, secrets);
    process.exitCode = 1;
  } finally {
    rmSync(temp, { recursive: true, force: true });
    evidence.completedAt = new Date().toISOString();
    writeFileSync(join(evidenceDir, 'evidence.json'), `${JSON.stringify(evidence, null, 2)}\n`);
    console.log(JSON.stringify({ result: evidence.result, sha, runUrl: evidence.runUrl, cleanup: evidence.cleanup, failure: evidence.failure ?? null, evidence: 'test-results/docker-smoke/evidence.json' }));
  }
  return evidence;
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  await runSmoke();
}
