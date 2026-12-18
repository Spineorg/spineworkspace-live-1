#!/usr/bin/env node
// Traceable Cloudflare Worker deploys from the release-authority repository.
// Operator guide: docs/WORKER_DEPLOYS.md. Decision: ADR-2026-12-18-04.
//
//   node tools/deploy-worker.mjs --config services/telemetry/wrangler.toml --message "wave 2a" --yes
//   node tools/deploy-worker.mjs --config services/knowledge/wrangler.toml --env prod --dry-run
//   node tools/deploy-worker.mjs rollback --worker spineworkspace-knowledge --previous --yes
//   node tools/deploy-worker.mjs scan

import { createInterface } from 'node:readline/promises'
import { fileURLToPath } from 'node:url'
import { createCloudflareClient } from './worker-deploy/cloudflare.mjs'
import { run } from './worker-deploy/deploy.mjs'
import { createProcessRunner } from './worker-deploy/process.mjs'

const root = fileURLToPath(new URL('..', import.meta.url)).replace(/\/+$/, '')
const interactive = Boolean(process.stdin.isTTY && process.stderr.isTTY)
const prompt = interactive
  ? async question => {
    const lines = createInterface({ input: process.stdin, output: process.stderr })
    try { return await lines.question(question) } finally { lines.close() }
  }
  : null

process.exitCode = await run({
  argv: process.argv.slice(2),
  root,
  cwd: process.cwd(),
  env: process.env,
  runner: createProcessRunner(),
  createCloudflare: credentials => createCloudflareClient({ ...credentials, fetch: globalThis.fetch }),
  fetch: globalThis.fetch,
  prompt,
  stdout: process.stdout,
  stderr: process.stderr,
})
