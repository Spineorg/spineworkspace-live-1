import { createHash } from 'node:crypto'
import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

const root = new URL('..', import.meta.url).pathname
const profile = process.argv[2] || 'development'
const previousHash = process.argv[3]
if (!previousHash) throw new Error('Previous planHash is required for a governed rollback proposal')
const source = JSON.parse(readFileSync(join(root, `release/deploy-${profile}.json`), 'utf8'))
const proposal = {
  version: 'spine-rollback-proposal.v1',
  profile,
  target: source.target,
  previousPlanHash: previousHash,
  rollbackPlanHash: `sha256:${createHash('sha256').update(`${profile}:${previousHash}:rollback`).digest('hex')}`,
  state: 'approval_required',
  dispatched: false,
  readbackRequired: true,
  note: 'A rollback is a consequential execution. It requires human approval and independent readback before reconciliation.',
}
writeFileSync(join(root, `release/rollback-${profile}.json`), JSON.stringify(proposal, null, 2) + '\n')
console.log(JSON.stringify(proposal, null, 2))
