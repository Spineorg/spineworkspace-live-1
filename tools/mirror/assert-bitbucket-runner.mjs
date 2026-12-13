import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { mappingFingerprint, SHA, UUID, validateMapping } from './config.mjs';
export function assertBitbucketRunner(env, platform, sha) {
  assert.equal(env.RUN_MIRROR_CI, '1', 'Bitbucket CI activation required');
  assert.notEqual(env.GITHUB_ACTIONS, 'true', 'GitHub Actions is not the selected runner');
  assert.equal(platform, 'linux', 'Linux runner required');
  const mapping = validateMapping(JSON.parse(env.SPINE_MIRROR_MAPPING_JSON ?? 'null'));
  assert(['seed-verification', 'bitbucket-primary'].includes(mapping.phase), 'Reviewed seed verification or accepted primary cutover required');
  if (mapping.phase === 'seed-verification') {
    assert.equal(sha, mapping.seed.sha, 'Pre-cutover CI must test the exact reviewed seed SHA');
    assert.equal(`refs/heads/${env.BITBUCKET_BRANCH}`, mapping.seed.ref, 'Pre-cutover CI must test the exact reviewed seed ref');
  }
  const d = mapping.destination;
  assert.equal(env.BITBUCKET_REPO_FULL_NAME, d.fullName, 'Bitbucket repository mapping mismatch');
  assert.equal(env.BITBUCKET_REPO_UUID, d.repositoryUuid, 'Bitbucket repository UUID mismatch');
  assert.equal(env.BITBUCKET_WORKSPACE, d.workspace, 'Bitbucket workspace mismatch');
  assert.equal(env.BITBUCKET_PROJECT_UUID, d.projectUuid, 'Bitbucket project UUID mismatch');
  assert(mapping.refs.includes(`refs/heads/${env.BITBUCKET_BRANCH}`), 'Bitbucket branch not allowlisted');
  assert(!env.BITBUCKET_TAG && !env.BITBUCKET_PR_ID, 'Only exact mirrored branch commits are supported');
  assert.match(sha, SHA); assert.equal(env.BITBUCKET_COMMIT, sha, 'Bitbucket commit differs from HEAD');
  assert.equal(env.REVIEWED_COMMIT_SHA, sha, 'Owner-reviewed Bitbucket SHA differs from checkout');
  assert.match(env.BITBUCKET_BUILD_NUMBER ?? '', /^[1-9]\d*$/, 'Bitbucket build number required');
  assert.match(env.BITBUCKET_PIPELINE_UUID ?? '', UUID, 'Bitbucket pipeline UUID required');
  assert.match(env.BITBUCKET_STEP_UUID ?? '', UUID, 'Bitbucket step UUID required');
  return { provider: 'bitbucket', phase: mapping.phase, repository: d.fullName, repositoryUuid: d.repositoryUuid, projectUuid: d.projectUuid, workspaceUuid: d.workspaceUuid,
    primaryRepository: mapping.phase === 'bitbucket-primary' ? d.fullName : null, initialSourceRepository: mapping.source.fullName, initialSourceRepositoryId: mapping.source.id, mappingFingerprint: mappingFingerprint(mapping),
    sha, expectedSha: env.REVIEWED_COMMIT_SHA, runId: env.BITBUCKET_BUILD_NUMBER, pipelineUuid: env.BITBUCKET_PIPELINE_UUID, stepUuid: env.BITBUCKET_STEP_UUID,
    runUrl: `https://bitbucket.org/${d.fullName}/pipelines/results/${env.BITBUCKET_BUILD_NUMBER}` };
}
export function dockerEndpoint(env) {
  assert(['unix:///var/run/docker.sock', 'tcp://localhost:2375'].includes(env.SMOKE_DOCKER_HOST), 'Explicit local Bitbucket Docker service endpoint required');
  assert(!env.DOCKER_HOST || env.DOCKER_HOST === env.SMOKE_DOCKER_HOST, 'Unexpected Docker host override');
  return env.SMOKE_DOCKER_HOST;
}
if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const result = spawnSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' }); assert.equal(result.status, 0);
  console.log(JSON.stringify(assertBitbucketRunner(process.env, process.platform, result.stdout.trim())));
}
