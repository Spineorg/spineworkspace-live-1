// Process execution for git and wrangler. The deploy tool only talks to the outside world through
// this runner (and the Cloudflare client and fetch), so tests can replace it with a script.

import { spawn } from 'node:child_process'
import { existsSync } from 'node:fs'
import { dirname, join, relative } from 'node:path'

// runner(command, args, { cwd, env, onOutput }) → Promise<{ code, stdout, stderr }>
// stdin is closed, so wrangler never waits for an answer; callers pass --yes where a prompt exists.
// An env entry set to undefined removes that variable from the child's environment.
export function createProcessRunner({ baseEnv = process.env } = {}) {
  return (command, args, options = {}) => new Promise(resolve => {
    let stdout = ''
    let stderr = ''
    let child
    const env = Object.fromEntries(Object.entries({ ...baseEnv, ...options.env }).filter(([, value]) => value !== undefined))
    try {
      child = spawn(command, args, { cwd: options.cwd, env, stdio: ['ignore', 'pipe', 'pipe'] })
    } catch (error) {
      resolve({ code: 127, stdout, stderr: error.message })
      return
    }
    child.stdout.on('data', chunk => { stdout += chunk; options.onOutput?.(String(chunk)) })
    child.stderr.on('data', chunk => { stderr += chunk; options.onOutput?.(String(chunk)) })
    child.on('error', error => resolve({ code: 127, stdout, stderr: `${stderr}${error.message}` }))
    child.on('close', code => resolve({ code: code ?? 1, stdout, stderr }))
  })
}

const SECRET_NAME = /TOKEN|SECRET|PASSWORD|PASSPHRASE|API_KEY|PRIVATE_KEY|CREDENTIAL|AUTH_KEY/i

// Values of secret-looking environment variables, for redaction of anything echoed to the operator.
export function secretValues(env) {
  return Object.entries(env ?? {})
    .filter(([name, value]) => SECRET_NAME.test(name) && typeof value === 'string' && value.length >= 8)
    .map(([, value]) => value)
}

export function redact(text, values) {
  let out = String(text ?? '')
  for (const value of values) out = out.split(value).join('[REDACTED]')
  // Credentials embedded in URLs (https://user:token@host) never reach the operator either.
  return out.replace(/(\b[a-z][a-z0-9+.-]*:\/\/)[^/\s:@]+:[^/\s@]+@/gi, '$1[REDACTED]@')
}

// The wrangler binary pinned by the Worker's package: the nearest node_modules/.bin/wrangler between
// the config directory and the repository root. Falls back to npx with the version from
// infra/deploy/workers.json, so the version is always explicit.
export function resolveWrangler({ root, configDir, version, exists = existsSync }) {
  let dir = configDir
  for (;;) {
    const candidate = join(dir, 'node_modules', '.bin', 'wrangler')
    if (exists(candidate)) return { command: candidate, args: [], source: relative(root, candidate) || candidate }
    if (dir === root || !dir.startsWith(root)) break
    const parent = dirname(dir)
    if (parent === dir) break
    dir = parent
  }
  return { command: 'npx', args: ['--yes', `wrangler@${version}`], source: `npx wrangler@${version}` }
}

// Wrangler writes one JSON object per line to WRANGLER_OUTPUT_FILE_PATH ("wrangler-session",
// "deploy", "version-upload", "version-deploy", ...). Returns the parsed entries.
export function parseWranglerOutput(text) {
  const entries = []
  for (const line of String(text ?? '').split('\n')) {
    if (!line.trim()) continue
    try { entries.push(JSON.parse(line)) } catch { /* ignore partial lines */ }
  }
  return entries
}
