/**
 * Approve a pull request and enable squash auto-merge after Verify SpineWorkspace
 * succeeds on that exact commit. Workflow edits stay open for a person.
 */

import { realpathSync } from 'node:fs'
import { pathToFileURL } from 'node:url'

const WORKFLOW_PREFIX = '.github/workflows/'
const APPROVE_BODY = 'Approved automatically because Verify SpineWorkspace passed on this commit.'
const WORKFLOW_COMMENT = 'This pull request changes `.github/workflows/` and was not auto-merged. A person needs to review and merge it.'
const DIFF_LIMIT_COMMENT = 'This pull request changes too many files to prove `.github/workflows/` is untouched, so it was not auto-merged. A person needs to review and merge it.'
const MISSING_TOKEN_MESSAGE = 'PR auto-approval is not armed. Set GH_TOKEN from the GitHub App.'
const AUTO_MERGE_DISABLED_MESSAGE = 'Auto-merge is off for this repository. Enable Settings, General, Pull Requests, Allow auto-merge.'
const TOKEN_REJECTED_MESSAGE = 'GitHub rejected the app token. Check the app installation and the PR_AUTO_APPROVE_APP_ID and PR_AUTO_APPROVE_APP_PRIVATE_KEY secrets.'
const SELF_APPROVAL_MESSAGE = 'The GitHub App cannot approve a pull request it opened. Install an app that does not author pull requests.'

const REQUIRED_ENV = ['REPO', 'HEAD_SHA', 'WORKFLOW_EVENT', 'WORKFLOW_CONCLUSION']
const FILE_PAGE_SIZE = 100
const MAX_FILE_PAGES = 20
const MERGEABILITY_ATTEMPTS = 5

export function isWorkflowPath(path) {
  return path === '.github/workflows' || path.startsWith(WORKFLOW_PREFIX)
}

export function pathsFromFiles(files) {
  const paths = []
  for (const file of files) {
    if (typeof file?.filename === 'string') paths.push(file.filename)
    if (typeof file?.previous_filename === 'string') paths.push(file.previous_filename)
  }
  return paths
}

function skip(reason, comment = null) {
  return { action: 'skip', reason, comment }
}

/**
 * @param {{
 *   event: string,
 *   conclusion: string,
 *   headSha: string,
 *   pullRequest: {
 *     number?: number,
 *     draft?: boolean,
 *     state?: string,
 *     merged?: boolean,
 *     headSha?: string,
 *     mergeable?: boolean | null,
 *     mergeableState?: string | null,
 *   } | null,
 *   changedPaths?: string[],
 *   diffTruncated?: boolean,
 * }} input
 */
export function decide(input) {
  if (input.event !== 'pull_request') return skip('not_pull_request')
  if (input.conclusion !== 'success') return skip('conclusion_not_success')
  const pullRequest = input.pullRequest
  if (!pullRequest) return skip('no_pull_request')
  if (pullRequest.merged) return skip('already_merged')
  if (pullRequest.state !== 'open') return skip('pull_request_closed')
  if (pullRequest.headSha !== input.headSha) return skip('sha_mismatch')
  if (pullRequest.draft) return skip('draft')
  if (input.diffTruncated) return skip('diff_too_large', DIFF_LIMIT_COMMENT)
  const changedPaths = input.changedPaths ?? []
  if (changedPaths.some(isWorkflowPath)) return skip('workflow_changes', WORKFLOW_COMMENT)
  if (pullRequest.mergeable === false || pullRequest.mergeableState === 'dirty') return skip('conflicts')
  if (pullRequest.mergeable == null) return skip('mergeability_unknown')
  return { action: 'approve_and_automerge', reason: 'checks_passed', comment: null }
}

function errorText(error) {
  const graphql = Array.isArray(error?.graphqlErrors) ? error.graphqlErrors.map(item => item.message).join(' ') : ''
  const rest = Array.isArray(error?.payload?.errors) ? error.payload.errors.map(item => item?.message ?? '').join(' ') : ''
  return `${error?.message ?? ''} ${graphql} ${rest}`
}

export function classifyGithubFailure(error) {
  const text = errorText(error)
  if (/auto merge is not allowed|auto-merge is not allowed|pull request auto merge is not allowed/i.test(text)) {
    return { exitCode: 1, reason: 'auto_merge_disabled', message: AUTO_MERGE_DISABLED_MESSAGE }
  }
  if (error?.status === 401 || error?.status === 403 || /bad credentials|resource not accessible/i.test(text)) {
    return { exitCode: 1, reason: 'token_rejected', message: TOKEN_REJECTED_MESSAGE }
  }
  if (/can ?not approve your own pull request|cannot approve your own pull request/i.test(text)) {
    return { exitCode: 1, reason: 'self_approval', message: SELF_APPROVAL_MESSAGE }
  }
  if (/already approved/i.test(text)) {
    return { exitCode: 0, reason: 'already_approved', message: null }
  }
  if (/already set to auto.?merge|auto-merge is already enabled|already set to be merged automatically|pull request is already merged/i.test(text)) {
    return { exitCode: 0, reason: 'already_set', message: null }
  }
  return null
}

function failureResult(classified) {
  return {
    exitCode: classified.exitCode,
    message: classified.message,
    decision: { action: 'skip', reason: classified.reason, comment: null },
  }
}

export async function execute(input, github, options = {}) {
  const attempts = options.attempts ?? MERGEABILITY_ATTEMPTS
  const sleep = options.sleep ?? (async () => {})
  let pullRequest = input.pullRequest === undefined ? await github.findPullRequest(input.headSha) : input.pullRequest
  if (pullRequest && pullRequest.state === 'open' && !pullRequest.merged && pullRequest.headSha === input.headSha) {
    for (let attempt = 0; pullRequest.mergeable == null && attempt < attempts; attempt += 1) {
      if (attempt > 0) await sleep()
      pullRequest = await github.refreshPullRequest(pullRequest.number)
    }
  }
  let changedPaths = input.changedPaths
  let diffTruncated = input.diffTruncated ?? false
  const headMatches = pullRequest && pullRequest.state === 'open' && !pullRequest.merged && !pullRequest.draft && pullRequest.headSha === input.headSha
  if (headMatches && changedPaths == null) {
    const listed = await github.listChangedPaths(pullRequest.number)
    changedPaths = listed.paths
    diffTruncated = listed.truncated
  }
  const decision = decide({
    event: input.event,
    conclusion: input.conclusion,
    headSha: input.headSha,
    pullRequest,
    changedPaths: changedPaths ?? [],
    diffTruncated,
  })
  if (decision.action === 'skip') {
    if (decision.comment && pullRequest?.number) await github.comment(pullRequest.number, decision.comment)
    return { exitCode: 0, decision }
  }
  try {
    await github.approve(pullRequest.number, APPROVE_BODY)
  } catch (error) {
    const classified = classifyGithubFailure(error)
    if (classified?.reason !== 'already_approved') {
      if (classified) return failureResult(classified)
      throw error
    }
  }
  try {
    await github.enableSquashAutoMerge(pullRequest.nodeId)
  } catch (error) {
    const classified = classifyGithubFailure(error)
    if (classified?.reason === 'already_set') return { exitCode: 0, decision }
    if (classified) return failureResult(classified)
    throw error
  }
  return { exitCode: 0, decision }
}

export function createGithub({ token, repo, fetchImpl = globalThis.fetch }) {
  const [owner, name] = repo.split('/')
  if (!owner || !name || repo.split('/').length !== 2) throw new Error('REPO must be owner/name.')

  async function request(path, { method = 'GET', body, accept } = {}) {
    const response = await fetchImpl(`https://api.github.com${path}`, {
      method,
      headers: {
        Authorization: `Bearer ${token}`,
        Accept: accept ?? 'application/vnd.github+json',
        'User-Agent': 'spine-pr-auto-merge',
        'X-GitHub-Api-Version': '2022-11-28',
        ...(body ? { 'Content-Type': 'application/json' } : {}),
      },
      body: body ? JSON.stringify(body) : undefined,
    })
    const text = await response.text()
    let payload = null
    if (text) {
      try {
        payload = JSON.parse(text)
      } catch {
        payload = { message: text }
      }
    }
    if (!response.ok) {
      const message = payload?.message || response.statusText || 'GitHub request failed'
      const error = new Error(message)
      error.status = response.status
      error.payload = payload
      throw error
    }
    return payload
  }

  function normalize(payload) {
    if (!payload) return null
    return {
      number: payload.number,
      nodeId: payload.node_id,
      draft: Boolean(payload.draft),
      state: payload.state,
      merged: Boolean(payload.merged_at || payload.merged),
      headSha: payload.head?.sha,
      mergeable: payload.mergeable === undefined ? null : payload.mergeable,
      mergeableState: payload.mergeable_state ?? null,
    }
  }

  return {
    async findPullRequest(headSha) {
      const pulls = await request(`/repos/${owner}/${name}/commits/${headSha}/pulls`)
      const open = (Array.isArray(pulls) ? pulls : []).filter(item => item.state === 'open')
      const exact = open.find(item => item.head?.sha === headSha)
      const chosen = exact ?? open[0]
      if (!chosen) return null
      return this.refreshPullRequest(chosen.number)
    },
    async refreshPullRequest(number) {
      return normalize(await request(`/repos/${owner}/${name}/pulls/${number}`))
    },
    async listChangedPaths(number) {
      const files = []
      for (let page = 1; page <= MAX_FILE_PAGES; page += 1) {
        const batch = await request(`/repos/${owner}/${name}/pulls/${number}/files?per_page=${FILE_PAGE_SIZE}&page=${page}`)
        const rows = Array.isArray(batch) ? batch : []
        files.push(...rows)
        if (rows.length < FILE_PAGE_SIZE) return { paths: pathsFromFiles(files), truncated: false }
      }
      return { paths: pathsFromFiles(files), truncated: true }
    },
    async approve(number, body) {
      await request(`/repos/${owner}/${name}/pulls/${number}/reviews`, {
        method: 'POST',
        body: { event: 'APPROVE', body },
      })
    },
    async enableSquashAutoMerge(nodeId) {
      const payload = await request('/graphql', {
        method: 'POST',
        body: {
          query: `mutation($pullRequestId: ID!) {
            enablePullRequestAutoMerge(input: { pullRequestId: $pullRequestId, mergeMethod: SQUASH }) {
              pullRequest { number }
            }
          }`,
          variables: { pullRequestId: nodeId },
        },
      })
      if (payload?.errors?.length) {
        const error = new Error(payload.errors.map(item => item.message).join('; '))
        error.graphqlErrors = payload.errors
        error.status = 200
        throw error
      }
    },
    async comment(number, body) {
      await request(`/repos/${owner}/${name}/issues/${number}/comments`, {
        method: 'POST',
        body: { body },
      })
    },
  }
}

export async function run(env, options = {}) {
  if (!env.GH_TOKEN) return { exitCode: 1, message: MISSING_TOKEN_MESSAGE }
  for (const key of REQUIRED_ENV) {
    if (!env[key]) return { exitCode: 1, message: `${key} is required.` }
  }
  const github = options.github ?? createGithub({ token: env.GH_TOKEN, repo: env.REPO, fetchImpl: options.fetchImpl })
  try {
    return await execute({
      event: env.WORKFLOW_EVENT,
      conclusion: env.WORKFLOW_CONCLUSION,
      headSha: env.HEAD_SHA,
    }, github, options)
  } catch (error) {
    const classified = classifyGithubFailure(error)
    if (classified) return failureResult(classified)
    throw error
  }
}

async function main() {
  const result = await run(process.env)
  if (result.decision) console.log(JSON.stringify(result.decision))
  if (result.message) console.error(result.message)
  process.exit(result.exitCode)
}

function invokedAsCli() {
  if (!process.argv[1]) return false
  try {
    return import.meta.url === pathToFileURL(realpathSync(process.argv[1])).href
  } catch {
    return false
  }
}

if (invokedAsCli()) {
  main().catch(error => {
    console.error(error instanceof Error ? error.message : String(error))
    process.exit(1)
  })
}
