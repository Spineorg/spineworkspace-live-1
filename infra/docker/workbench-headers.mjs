import { readFileSync, writeFileSync } from 'node:fs'
import { withClerkPolicy } from '../../contracts/clerk-policy.mjs'

const config = new URL('nginx.conf', import.meta.url)
writeFileSync(config, withClerkPolicy(readFileSync(config, 'utf8'), process.env.CLERK_FRONTEND_HOST || undefined))
