// Git preconditions for a traceable deploy: the commit being deployed must be clean, pushed and
// owned by the release-authority repository. Every git call goes through the injected runner.
//
// The expected repository is read from repository configuration (see settings.mjs), never from a
// constant here: the predecessor's release scripts hard-coded their repository and broke when the
// GitHub organisation moved.

const SCP_LIKE = /^(?:[^@/\s]+@)?([^:/\s]+):(?!\/\/)(.+)$/

// Normalises SSH, HTTPS, git:// and "github:owner/repo" forms to { host, owner, name, slug, key }.
// Credentials embedded in a URL are dropped and never returned.
export function normalizeRepository(input) {
  if (typeof input !== 'string') return null
  let value = input.trim()
  if (!value) return null
  let host
  let path
  const shorthand = /^(github|gitlab|bitbucket):([^/\s]+\/[^/\s]+)$/i.exec(value)
  if (shorthand) {
    host = { github: 'github.com', gitlab: 'gitlab.com', bitbucket: 'bitbucket.org' }[shorthand[1].toLowerCase()]
    path = shorthand[2]
  } else if (/^[a-z][a-z0-9+.-]*:\/\//i.test(value)) {
    value = value.replace(/^git\+/i, '')
    let url
    try { url = new URL(value) } catch { return null }
    if (!['https:', 'http:', 'ssh:', 'git:'].includes(url.protocol)) return null
    host = url.hostname
    path = decodeURIComponent(url.pathname)
  } else {
    const scp = SCP_LIKE.exec(value)
    if (!scp) return null
    host = scp[1]
    path = scp[2]
  }
  const parts = path.replace(/^\/+/, '').replace(/\/+$/, '').replace(/\.git$/i, '').split('/')
  if (parts.length !== 2 || parts.some(part => !part)) return null
  const [owner, name] = parts
  const cleanHost = host.toLowerCase().replace(/^www\./, '')
  return { host: cleanHost, owner, name, slug: `${owner}/${name}`, key: `${cleanHost}/${owner}/${name}`.toLowerCase() }
}

// Parses `git status --porcelain=v1 -z`. Renamed and copied entries carry their source path as the
// next NUL-separated field.
export function parsePorcelain(output) {
  const fields = output.split('\0')
  const entries = []
  for (let i = 0; i < fields.length; i++) {
    const field = fields[i]
    if (field.length < 4) continue
    const status = field.slice(0, 2)
    entries.push({ status, path: field.slice(3) })
    if (status[0] === 'R' || status[0] === 'C') i++
  }
  return entries
}

function isUnder(path, directory) {
  const dir = directory.replace(/\/+$/, '')
  return path === dir || path.startsWith(`${dir}/`)
}

// Returns { checks, warnings, source }. A check is { id, ok, message }. Nothing here changes the
// working tree; `git fetch` only refreshes the remote-tracking ref of the claimed branch.
export async function inspectSource({ runner, root, settings, authority, branch: claimedBranch = null, env = {}, fetch = true }) {
  const git = args => runner('git', ['-C', root, ...args])
  const checks = []
  const warnings = []
  const check = (id, ok, message) => { checks.push({ id, ok, message }); return ok }
  const remote = settings.remote
  const source = { repository: authority.slug, remote, branch: null, commit: null, shortCommit: null, subject: null, remoteTip: null, behindRemoteTip: null }

  const remoteUrl = await git(['remote', 'get-url', remote])
  const actual = remoteUrl.code === 0 ? normalizeRepository(remoteUrl.stdout.trim()) : null
  if (remoteUrl.code !== 0) check('release-authority', false, `git remote "${remote}" is not configured.`)
  else if (!actual) check('release-authority', false, `git remote "${remote}" is not a recognisable repository URL.`)
  else check('release-authority', actual.key === authority.key,
    actual.key === authority.key
      ? `${remote} is ${actual.host}/${actual.slug}, the release authority.`
      : `${remote} is ${actual.host}/${actual.slug}, but the release authority is ${authority.host}/${authority.slug} (${settings.releaseAuthority.file} → ${settings.releaseAuthority.field}).`)

  const status = await git(['status', '--porcelain=v1', '-z', '--untracked-files=all'])
  if (status.code !== 0) check('clean-tree', false, `git status failed: ${firstLine(status.stderr)}`)
  else {
    const dirty = parsePorcelain(status.stdout).filter(entry => !isUnder(entry.path, settings.recordDirectory))
    check('clean-tree', dirty.length === 0, dirty.length === 0
      ? `Working tree is clean (release records under ${settings.recordDirectory}/ are ignored).`
      : `Working tree is dirty: ${dirty.slice(0, 8).map(entry => `${entry.status.trim() || '?'} ${entry.path}`).join(', ')}${dirty.length > 8 ? ` and ${dirty.length - 8} more` : ''}. Commit and push, or stash, first.`)
  }

  const symbolic = await git(['symbolic-ref', '--quiet', '--short', 'HEAD'])
  const attached = symbolic.code === 0 ? symbolic.stdout.trim() : null
  const ciBranch = env.GITHUB_REF_TYPE === 'branch' || String(env.GITHUB_REF ?? '').startsWith('refs/heads/') ? env.GITHUB_REF_NAME || null : null
  let branch = attached ?? claimedBranch ?? ciBranch
  if (attached && claimedBranch && claimedBranch !== attached) {
    check('branch', false, `HEAD is on branch "${attached}", not "${claimedBranch}".`)
    branch = null
  } else if (!branch) {
    check('branch', false, 'HEAD is detached. Pass --branch <name> to say which pushed branch this commit belongs to.')
  } else {
    check('branch', settings.releaseBranches.includes(branch),
      settings.releaseBranches.includes(branch)
        ? `Deploying from branch "${branch}".`
        : `Branch "${branch}" is not a release branch (${settings.releaseBranches.join(', ')}; see infra/deploy/workers.json).`)
  }
  source.branch = branch

  const head = await git(['rev-parse', '--verify', 'HEAD^{commit}'])
  if (head.code !== 0) {
    check('head-on-remote', false, 'Cannot resolve HEAD.')
    return { checks, warnings, source }
  }
  source.commit = head.stdout.trim()
  source.shortCommit = source.commit.slice(0, 12)
  const subject = await git(['log', '-1', '--format=%s', source.commit])
  source.subject = subject.code === 0 ? subject.stdout.trim() : null

  if (branch) {
    const trackingRef = `refs/remotes/${remote}/${branch}`
    if (fetch) {
      const fetched = await git(['fetch', '--quiet', '--no-tags', remote, `+refs/heads/${branch}:${trackingRef}`])
      if (fetched.code !== 0) check('head-on-remote', false, `Cannot fetch ${remote}/${branch}: ${firstLine(fetched.stderr)}`)
    } else {
      warnings.push(`Did not fetch ${remote}/${branch} (--no-fetch); the containment check uses the local remote-tracking ref.`)
    }
    if (!checks.some(entry => entry.id === 'head-on-remote')) {
      const tip = await git(['rev-parse', '--verify', `${trackingRef}^{commit}`])
      if (tip.code !== 0) check('head-on-remote', false, `${remote}/${branch} does not exist. Push the branch first.`)
      else {
        source.remoteTip = tip.stdout.trim()
        const contained = await git(['merge-base', '--is-ancestor', source.commit, trackingRef])
        const ok = contained.code === 0
        check('head-on-remote', ok, ok
          ? `HEAD ${source.shortCommit} is on ${remote}/${branch}.`
          : `HEAD ${source.shortCommit} is not on ${remote}/${branch}. Push it (or merge it) before deploying.`)
        if (ok && source.remoteTip !== source.commit) {
          const behind = await git(['rev-list', '--count', `${source.commit}..${trackingRef}`])
          source.behindRemoteTip = behind.code === 0 ? Number(behind.stdout.trim()) : null
          warnings.push(`HEAD is ${source.behindRemoteTip ?? 'some'} commit(s) behind ${remote}/${branch} (${source.remoteTip.slice(0, 12)}). You are deploying an older commit.`)
        } else if (ok) source.behindRemoteTip = 0
      }
    }
  }

  if (env.GITHUB_ACTIONS === 'true') {
    const ciRepository = normalizeRepository(`github:${env.GITHUB_REPOSITORY ?? ''}`)
    check('ci-repository', ciRepository?.key === authority.key, `GITHUB_REPOSITORY is ${env.GITHUB_REPOSITORY ?? 'unset'}; the release authority is ${authority.slug}.`)
    if (env.GITHUB_SHA) check('ci-commit', env.GITHUB_SHA === source.commit, `GITHUB_SHA ${String(env.GITHUB_SHA).slice(0, 12)} ${env.GITHUB_SHA === source.commit ? 'matches' : 'does not match'} HEAD ${source.shortCommit}.`)
  }
  return { checks, warnings, source }
}

function firstLine(text) {
  return String(text ?? '').trim().split('\n')[0] || 'no detail'
}
