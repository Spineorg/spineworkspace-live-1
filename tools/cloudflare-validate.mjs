import { readFileSync } from 'node:fs'
import { join } from 'node:path'

const root = new URL('..', import.meta.url).pathname
const fileFor = {
  cloudflare: 'infra/cloudflare/wrangler.toml',
  'cloudflare-dev': 'infra/cloudflare/wrangler.sandbox.toml',
}
const files = fileFor[process.env.DEPLOY_TARGET] ? [fileFor[process.env.DEPLOY_TARGET]] : Object.values(fileFor)
const required = process.env.RUN_CLOUDFLARE_DEPLOY === '1'
const placeholders = ['00000000-0000-0000-0000-000000000000', '00000000000000000000000000000000']
const missing = []
for (const file of files) {
  const source = readFileSync(join(root, file), 'utf8')
  for (const placeholder of placeholders) if (source.includes(placeholder)) missing.push({ file, placeholder })
  if (/(?:database_id|id)\s*=\s*["']{2}/.test(source)) missing.push({ file, placeholder: 'unconfigured_resource_id' })
}
if (required && missing.length) {
  console.error(JSON.stringify({ state: 'configuration_required', missing, note: 'Replace placeholder D1 and KV resource IDs before deployment.' }, null, 2))
  process.exit(1)
}
console.log(JSON.stringify({ state: required ? 'configuration_required' : 'declared', missing, note: required ? 'Replace placeholder resource IDs before deployment.' : 'Cloudflare resources remain declarative until real IDs are supplied.' }, null, 2))
