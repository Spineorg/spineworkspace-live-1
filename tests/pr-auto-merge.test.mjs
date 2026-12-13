import test from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import {
  classifyGithubFailure,
  createGithub,
  decide,
  execute,
  isWorkflowPath,
  pathsFromFiles,
  run,
} from '../tools/pr-auto-merge.mjs'

const root = new URL('..', import.meta.url).pathname
const read = path => readFileSync(join(root, path), 'utf8')
const headSha = 'a'.repeat(40)

function pullRequest(overrides = {}) {
  return {
    number: 12,
    nodeId: 'PR_12',
    draft: false,
    state: 'open',
    merged: false,
    headSha,
    mergeable: true,
    mergeableState: 'clean',
    ...overrides,
  }
}

function ready(overrides = {}) {
  return {
    event: 'pull_request',
    conclusion: 'success',
    headSha,
    pullRequest: pullRequest(),
    changedPaths: ['services/platform/src/app.ts'],
    diffTruncated: false,
    ...overrides,
  }
}

test('workflow paths include the directory, nested files, and renames', () => {
  assert.equal(isWorkflowPath('.github/workflows/ci.yml'), true)
  assert.equal(isWorkflowPath('.github/workflows'), true)
  assert.equal(isWorkflowPath('.github/workflows-extra/ci.yml'), false)
  assert.equal(isWorkflowPath('services/platform/src/app.ts'), false)
  assert.deepEqual(pathsFromFiles([
    { filename: 'README.md', previous_filename: '.github/workflows/old.yml' },
    { filename: '.github/workflows/ci.yml' },
  ]), ['README.md', '.github/workflows/old.yml', '.github/workflows/ci.yml'])
})

test('a successful pull request with an unchanged workflow is approved and set to auto-merge', () => {
  assert.deepEqual(decide(ready()), { action: 'approve_and_automerge', reason: 'checks_passed', comment: null })
})

test('runs that are not a successful pull request are skipped', () => {
  assert.equal(decide(ready({ event: 'push' })).reason, 'not_pull_request')
  assert.equal(decide(ready({ conclusion: 'failure' })).reason, 'conclusion_not_success')
  assert.equal(decide(ready({ conclusion: 'cancelled' })).reason, 'conclusion_not_success')
  assert.equal(decide(ready({ pullRequest: null })).reason, 'no_pull_request')
})

test('stale, draft, closed, conflicting, and workflow-changing pull requests stay open', () => {
  assert.equal(decide(ready({ pullRequest: pullRequest({ headSha: 'b'.repeat(40) }) })).reason, 'sha_mismatch')
  assert.equal(decide(ready({ pullRequest: pullRequest({ draft: true }) })).reason, 'draft')
  assert.equal(decide(ready({ pullRequest: pullRequest({ state: 'closed' }) })).reason, 'pull_request_closed')
  assert.equal(decide(ready({ pullRequest: pullRequest({ merged: true, state: 'closed' }) })).reason, 'already_merged')
  assert.equal(decide(ready({ pullRequest: pullRequest({ mergeable: false, mergeableState: 'dirty' }) })).reason, 'conflicts')
  assert.equal(decide(ready({ pullRequest: pullRequest({ mergeable: null }) })).reason, 'mergeability_unknown')
  const workflow = decide(ready({ changedPaths: ['docs/CURSOR_CLOUD_AGENTS.md', '.github/workflows/ci.yml'] }))
  assert.equal(workflow.reason, 'workflow_changes')
  assert.match(workflow.comment, /`.github\/workflows\/`/)
  assert.match(workflow.comment, /person needs to review and merge/)
  const renamed = decide(ready({ changedPaths: ['.github/workflows/close-cursor-prs.yml'] }))
  assert.equal(renamed.action, 'skip')
  const truncated = decide(ready({ diffTruncated: true, changedPaths: [] }))
  assert.equal(truncated.reason, 'diff_too_large')
  assert.equal(truncated.action, 'skip')
})

test('a blocked but mergeable pull request still auto-merges', () => {
  const decision = decide(ready({ pullRequest: pullRequest({ mergeable: true, mergeableState: 'blocked' }) }))
  assert.equal(decision.action, 'approve_and_automerge')
})

test('execute approves and enables squash auto-merge for a green pull request', async () => {
  const calls = []
  const github = {
    async approve(number, body) { calls.push(['approve', number, body]) },
    async enableSquashAutoMerge(nodeId) { calls.push(['auto-merge', nodeId]) },
    async comment() { throw new Error('comment is not expected') },
  }
  const result = await execute(ready(), github)
  assert.equal(result.exitCode, 0)
  assert.equal(result.decision.action, 'approve_and_automerge')
  assert.deepEqual(calls, [
    ['approve', 12, 'Approved automatically because Verify SpineWorkspace passed on this commit.'],
    ['auto-merge', 'PR_12'],
  ])
})

test('execute comments and does not approve when workflows change', async () => {
  const calls = []
  const github = {
    async comment(number, body) { calls.push(['comment', number, body]) },
    async approve() { throw new Error('approve is not expected') },
    async enableSquashAutoMerge() { throw new Error('auto-merge is not expected') },
  }
  const result = await execute(ready({ changedPaths: ['.github/workflows/ci.yml'] }), github)
  assert.equal(result.exitCode, 0)
  assert.equal(result.decision.reason, 'workflow_changes')
  assert.equal(calls.length, 1)
  assert.equal(calls[0][0], 'comment')
  assert.equal(calls[0][1], 12)
})

test('execute skips conflicts without approving', async () => {
  const github = {
    async approve() { throw new Error('approve is not expected') },
    async enableSquashAutoMerge() { throw new Error('auto-merge is not expected') },
    async comment() { throw new Error('comment is not expected') },
  }
  const result = await execute(ready({ pullRequest: pullRequest({ mergeable: false }) }), github)
  assert.equal(result.exitCode, 0)
  assert.equal(result.decision.reason, 'conflicts')
})

test('execute waits until mergeability is known', async () => {
  let refreshes = 0
  const github = {
    async refreshPullRequest() {
      refreshes += 1
      return pullRequest({ mergeable: refreshes > 1 ? true : null })
    },
    async listChangedPaths() { return { paths: ['README.md'], truncated: false } },
    async approve() {},
    async enableSquashAutoMerge() {},
    async comment() { throw new Error('comment is not expected') },
  }
  const result = await execute(ready({
    pullRequest: pullRequest({ mergeable: null }),
    changedPaths: undefined,
  }), github, { sleep: async () => {} })
  assert.equal(result.exitCode, 0)
  assert.equal(result.decision.action, 'approve_and_automerge')
  assert.equal(refreshes, 2)
})

test('github failures that block auto-merge exit non-zero and other expected states do not', () => {
  assert.equal(classifyGithubFailure({ message: 'Pull request Auto Merge is not allowed for this repository' }).reason, 'auto_merge_disabled')
  assert.equal(classifyGithubFailure({ status: 401, message: 'Bad credentials' }).exitCode, 1)
  assert.equal(classifyGithubFailure({ status: 403, message: 'Resource not accessible by integration' }).reason, 'token_rejected')
  assert.equal(classifyGithubFailure({ message: 'Can not approve your own pull request' }).reason, 'self_approval')
  assert.equal(classifyGithubFailure({ message: 'User has already approved this pull request' }).reason, 'already_approved')
  assert.equal(classifyGithubFailure({
    status: 422,
    message: 'Validation Failed',
    payload: { errors: [{ message: 'Can not approve your own pull request' }] },
  }).reason, 'self_approval')
  assert.equal(classifyGithubFailure({ message: 'Pull request is already set to be merged automatically' }).exitCode, 0)
  assert.equal(classifyGithubFailure({ message: 'secondary rate limit' }), null)
})

test('execute returns a non-zero result when auto-merge is disabled after approval', async () => {
  const github = {
    async approve() {},
    async enableSquashAutoMerge() {
      const error = new Error('Pull request Auto Merge is not allowed for this repository')
      error.graphqlErrors = [{ message: 'Pull request Auto Merge is not allowed for this repository' }]
      throw error
    },
    async comment() {},
  }
  const result = await execute(ready(), github)
  assert.equal(result.exitCode, 1)
  assert.equal(result.decision.reason, 'auto_merge_disabled')
  assert.match(result.message, /Allow auto-merge/)
})

test('an already approved review still enables auto-merge', async () => {
  const calls = []
  const github = {
    async approve() {
      const error = new Error('Can not approve a pull request that is already approved')
      throw error
    },
    async enableSquashAutoMerge(nodeId) { calls.push(nodeId) },
    async comment() {},
  }
  const result = await execute(ready(), github)
  assert.equal(result.exitCode, 0)
  assert.deepEqual(calls, ['PR_12'])
})

test('run refuses to call GitHub without the app token or required inputs', async () => {
  const missingToken = await run({})
  assert.equal(missingToken.exitCode, 1)
  assert.match(missingToken.message, /GH_TOKEN/)
  const missingRepo = await run({ GH_TOKEN: 'token', HEAD_SHA: headSha, WORKFLOW_EVENT: 'pull_request', WORKFLOW_CONCLUSION: 'success' })
  assert.equal(missingRepo.exitCode, 1)
  assert.match(missingRepo.message, /REPO/)
})

test('run uses the GitHub client to approve the open pull request for the head SHA', async () => {
  const calls = []
  function json(payload, status = 200) {
    return {
      ok: status >= 200 && status < 300,
      status,
      statusText: status === 200 ? 'OK' : 'Forbidden',
      async text() { return JSON.stringify(payload) },
    }
  }
  const fetchImpl = async (url, init = {}) => {
    calls.push([init.method ?? 'GET', String(url), init.body ? JSON.parse(init.body) : null])
    const path = String(url)
    if (path.endsWith(`/commits/${headSha}/pulls`)) {
      return json([{ number: 12, state: 'open', head: { sha: headSha } }])
    }
    if (path.endsWith('/pulls/12')) return json({
      number: 12,
      node_id: 'PR_12',
      draft: false,
      state: 'open',
      merged: false,
      head: { sha: headSha },
      mergeable: true,
      mergeable_state: 'clean',
    })
    if (path.includes('/pulls/12/files')) return json([{ filename: 'README.md' }])
    if (path.endsWith('/pulls/12/reviews')) return json({ id: 1 })
    if (path.endsWith('/graphql')) return json({ data: { enablePullRequestAutoMerge: { pullRequest: { number: 12 } } } })
    return json({ message: 'unexpected' }, 404)
  }
  const result = await run({
    GH_TOKEN: 'app-token',
    REPO: 'Spineorg/spineworkspace-live-1',
    HEAD_SHA: headSha,
    WORKFLOW_EVENT: 'pull_request',
    WORKFLOW_CONCLUSION: 'success',
  }, { fetchImpl })
  assert.equal(result.exitCode, 0)
  assert.equal(result.decision.action, 'approve_and_automerge')
  assert.equal(calls[0][0], 'GET')
  assert.match(calls[0][1], /\/commits\/[a]{40}\/pulls$/)
  const review = calls.find(call => call[1].endsWith('/reviews'))
  assert.equal(review[0], 'POST')
  assert.equal(review[2].event, 'APPROVE')
  const merge = calls.find(call => call[1].endsWith('/graphql'))
  assert.equal(merge[2].variables.pullRequestId, 'PR_12')
  assert.match(merge[2].query, /mergeMethod: SQUASH/)
  const authorization = calls.length
  assert.ok(authorization > 0)
})

test('a rejected app token exits non-zero before merging', async () => {
  const fetchImpl = async () => ({
    ok: false,
    status: 401,
    statusText: 'Unauthorized',
    async text() { return JSON.stringify({ message: 'Bad credentials' }) },
  })
  const result = await run({
    GH_TOKEN: 'expired',
    REPO: 'Spineorg/spineworkspace-live-1',
    HEAD_SHA: headSha,
    WORKFLOW_EVENT: 'pull_request',
    WORKFLOW_CONCLUSION: 'success',
  }, { fetchImpl })
  assert.equal(result.exitCode, 1)
  assert.equal(result.decision.reason, 'token_rejected')
})

test('the closer workflow is gone and the green-PR workflow trusts main', () => {
  assert.equal(existsSync(join(root, '.github/workflows/close-cursor-prs.yml')), false)
  const workflow = read('.github/workflows/auto-merge-green-prs.yml')
  assert.match(workflow, /workflows: \["Verify SpineWorkspace"\]/)
  assert.match(workflow, /types: \[completed\]/)
  assert.match(workflow, /github\.event\.workflow_run\.event == 'pull_request'/)
  assert.match(workflow, /github\.event\.workflow_run\.conclusion == 'success'/)
  assert.match(workflow, /contents: read/)
  assert.match(workflow, /actions\/create-github-app-token@v2/)
  assert.match(workflow, /PR_AUTO_APPROVE_APP_ID/)
  assert.match(workflow, /PR_AUTO_APPROVE_APP_PRIVATE_KEY/)
  assert.match(workflow, /ref: \$\{\{ github\.event\.repository\.default_branch \}\}/)
  assert.match(workflow, /persist-credentials: false/)
  assert.match(workflow, /GH_TOKEN: \$\{\{ steps\.app-token\.outputs\.token \}\}/)
  assert.doesNotMatch(workflow, /ref: \$\{\{ github\.event\.workflow_run\.head_sha \}\}/)
  assert.match(read('package.json'), /node --test tests\/pr-auto-merge\.test\.mjs/)
  assert.match(read('.github/workflows/ci.yml'), /ready_for_review/)
  assert.doesNotMatch(workflow, /pull-requests: write/)
})

test('createGithub rejects a repository slug that is not owner/name', () => {
  assert.throws(() => createGithub({ token: 'token', repo: 'spineworkspace-live-1', fetchImpl: async () => { throw new Error('network') } }), /owner\/name/)
})
