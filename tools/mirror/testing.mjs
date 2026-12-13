// Explicit synthetic identity for unit tests only; never read by the runtime CLI.
import { SOURCE } from './config.mjs';
export function fixtureMapping() {
  return { version: 1, enabled: true, phase: 'bitbucket-primary', cutover: { reviewReference: 'synthetic-owner-acceptance', acceptedAt: '2026-12-13T00:00:00.000Z', verifiedSeedSha: 'a'.repeat(40), verificationRunUrl: 'https://bitbucket.org/fixture-workspace/fixture-mirror/pipelines/results/7' }, source: { ...SOURCE, private: true }, refs: ['refs/heads/main'], destination: {
    verified: true, private: true, workspace: 'fixture-workspace', repository: 'fixture-mirror', fullName: 'fixture-workspace/fixture-mirror',
    url: 'https://bitbucket.org/fixture-workspace/fixture-mirror.git', workspaceUuid: '{11111111-1111-1111-1111-111111111111}', projectUuid: '{22222222-2222-2222-2222-222222222222}', repositoryUuid: '{33333333-3333-3333-3333-333333333333}',
    verifiedAt: '2026-12-13T00:00:00.000Z', reviewReference: 'synthetic-local-test-only',
  } };
}
export function fixtureRunner(sha) {
  const m = fixtureMapping(); const d = m.destination;
  return { RUN_MIRROR_CI: '1', RUN_DOCKER_SMOKE: '1', SMOKE_DOCKER_HOST: 'unix:///var/run/docker.sock', SPINE_MIRROR_MAPPING_JSON: JSON.stringify(m),
    BITBUCKET_REPO_FULL_NAME: d.fullName, BITBUCKET_REPO_UUID: d.repositoryUuid, BITBUCKET_PROJECT_UUID: d.projectUuid, BITBUCKET_WORKSPACE: d.workspace,
    BITBUCKET_COMMIT: sha, REVIEWED_COMMIT_SHA: sha, BITBUCKET_BRANCH: 'main', BITBUCKET_BUILD_NUMBER: '7',
    BITBUCKET_PIPELINE_UUID: '{44444444-4444-4444-4444-444444444444}', BITBUCKET_STEP_UUID: '{55555555-5555-5555-5555-555555555555}' };
}
