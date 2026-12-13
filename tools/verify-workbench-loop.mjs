// Run after building Platform and Workbench. All requests stay on the local test origin.
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { readFile } from 'node:fs/promises'
import { extname } from 'node:path'

const { chromium } = createRequire(new URL('../packages/service-management-ui/package.json', import.meta.url))('playwright')
Object.assign(process.env, {
  NODE_ENV: 'test', REPLIT_DEPLOYMENT: '0',
  GOVERNED_EXECUTION_PREVIEW: '1', GOVERNED_EXECUTION_PERSISTENCE: 'memory',
  ORGANIZATION_MEMORY_PREVIEW: '1', ORGANIZATION_MEMORY_PERSISTENCE: 'memory',
})
for (const key of ['DATABASE_URL', 'SPINE_GATEWAY_URL', 'ONE_AUTH_JWKS_URL', 'ONE_AUTH_ISSUER', 'ONE_AUTH_AUDIENCE']) delete process.env[key]
const { default: app } = await import('../apps/platform/dist/boot.js')
const root = new URL('../apps/workbench/dist/', import.meta.url)
const origin = 'https://workbench.invalid'
const mime = { '.js': 'application/javascript', '.css': 'text/css', '.html': 'text/html', '.woff2': 'font/woff2', '.svg': 'image/svg+xml' }
const browser = await chromium.launch()
try {
  const page = await browser.newPage({ viewport: { width: 1380, height: 920 } })
  const errors = []
  const requests = []
  page.setDefaultTimeout(6000)
  page.on('pageerror', error => errors.push(error.message))
  await page.route('**/*', async route => {
    const req = route.request()
    const url = new URL(req.url())
    if (url.origin !== origin) { errors.push('Unexpected external request'); return route.abort() }
    const path = url.pathname
    if (path.startsWith('/api/')) {
      const input = { method: req.method(), headers: req.headers(), body: req.postData() ?? undefined }
      const response = await app.request(url.href, input)
      requests.push({ path, method: input.method, status: response.status })
      return route.fulfill({ status: response.status, headers: Object.fromEntries(response.headers), body: await response.text() })
    }
    const file = path === '/' ? 'index.html' : path.slice(1)
    if (!/^(?:index\.html|assets\/[a-zA-Z0-9_.-]+|[a-zA-Z0-9_-]+\.svg)$/.test(file)) return route.fulfill({ status: 404 })
    const body = await readFile(new URL(file, root)).catch(() => null)
    return body ? route.fulfill({ body, contentType: mime[extname(file)] ?? 'application/octet-stream' }) : route.fulfill({ status: 404 })
  })
  const button = name => page.getByRole('button', { name, exact: true })
  const dialog = page.getByRole('dialog')
  const choose = async () => {
    const input = dialog.getByRole('combobox', { name: 'Connection' })
    await input.waitFor()
    assert.equal(await input.inputValue(), '')
    await input.selectOption('conn_salesforce_revenue')
  }
  await page.goto(origin + '/#/workbench')
  await page.locator('.wb-memory-meta').waitFor()
  for (const message of ['Normalized and projected', 'Duplicate prevented']) {
    await button('Sync host data').click()
    await choose()
    assert.equal(await button('Sync account').isEnabled(), false)
    await dialog.getByLabel('Account ID').fill('account-loop-test')
    await button('Sync account').click()
    await page.locator('.wb-twin-result', { hasText: message }).waitFor()
  }
  assert(!requests.some(r => r.path.includes('approvals')))
  await page.setViewportSize({ width: 375, height: 850 })
  for (const approve of [false, true]) {
    const reason = approve ? 'Pause the demo binding for planned maintenance' : 'Review a proposed pause'
    await button('Assign your Twin').click()
    await choose()
    assert.equal(await button('Prepare proposal').isEnabled(), false)
    await dialog.getByRole('combobox', { name: 'Action' }).selectOption('connector.binding.suspend')
    await dialog.getByLabel('Reason for the proposal').fill(reason)
    await button('Prepare proposal').click()
    await page.locator('.wb-twin-result', { hasText: 'Suspension proposed' }).waitFor()
    await button("Approve Twin's Action").click()
    const summary = await dialog.locator('.wb-plan-summary').innerText()
    assert(summary.includes(reason) && summary.includes('conn_salesforce_revenue') && summary.includes('sha256:'))
    assert.equal(await dialog.evaluate(el => el.scrollWidth > el.clientWidth), false)
    assert.equal(await button('Approve suspension').isEnabled(), false)
    assert(!requests.some(r => r.path.includes('/approvals/') && !r.path.endsWith('/reject')))
    await dialog.getByLabel('Reason for your decision').fill(approve ? 'Approved for this isolated demo' : 'No pause needed')
    await button(approve ? 'Approve suspension' : 'Reject proposal').click()
    await page.locator('.wb-twin-result', { hasText: approve ? 'reconciled after independent readback' : 'Proposal rejected' }).waitFor()
    assert.equal(await button("Approve Twin's Action").isEnabled(), false)
  }
  assert.equal(requests.filter(r => r.path.endsWith('/reject')).length, 1)
  assert.equal(requests.filter(r => r.path.includes('/approvals/') && !r.path.endsWith('/reject')).length, 1)
  assert.deepEqual(requests.filter(r => r.status >= 400), [])
  assert.deepEqual(errors, [])
  console.log('Workbench browser proof passed using isolated preview data. Sync, deduplication, proposal, rejection, approval and readback verified.')
} finally {
  await browser.close()
}
