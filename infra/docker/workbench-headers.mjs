import { readFileSync, writeFileSync } from 'node:fs'

// Only Workbench loads Clerk. Never add a wildcard script origin to the shared Marketing template.
const host = process.env.CLERK_FRONTEND_HOST || 'clerk.spineworkspace.com'
if (host.length > 253 || !host.includes('.') ||
    !host.split('.').every(label => /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/i.test(label))) {
  throw new Error('Expected a DNS hostname for CLERK_FRONTEND_HOST')
}
const config = new URL('nginx.conf', import.meta.url)
const original = readFileSync(config, 'utf8')
const clerk = 'https://' + host
const challenges = 'https://challenges.cloudflare.com https://*.protect.clerk.com'
const policy = [
  "script-src 'self' " + clerk + ' ' + challenges,
  "worker-src 'self' blob:",
  "frame-src 'self' " + clerk + ' ' + challenges,
].join('; ') + ';'
const updated = original.replace("script-src 'self';", policy)
if (updated === original) throw new Error('Missing Workbench script policy')
writeFileSync(config, updated)
