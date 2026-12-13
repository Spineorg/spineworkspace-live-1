import assert from 'node:assert/strict'
import { access, mkdtemp, rm } from 'node:fs/promises'
import { constants } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { build } from 'esbuild'
import { openHeadlessFixture } from './headless-browser'

/** Test-only Clerk hook adapter. Tokens still go through the real HTTP/JWT and
 * current-membership server checks. This is not an external identity proof. */
export async function buildWorkbenchFixtureBundle(options: { apiOrigin?: string; surface?: 'workbench' | 'environment' | 'administration' } = {}) {
  const root = fileURLToPath(new URL('../../../../', import.meta.url))
  const bundle = await build({
    absWorkingDir: root, nodePaths: [join(root, 'apps/platform/node_modules')], bundle: true, write: false,
    format: 'esm', platform: 'browser', jsx: 'automatic',
    define: { 'import.meta.env': JSON.stringify({ DEV: false, VITE_CLERK_PUBLISHABLE_KEY: 'pk_test_isolated_fixture', VITE_PLATFORM_API_URL: options.apiOrigin ?? '' }), 'process.env.NODE_ENV': JSON.stringify('test') },
    plugins: [{ name: 'isolated-session-hook', setup(plugin) {
      plugin.onResolve({ filter: /^@clerk\/react$/ }, () => ({ path: 'fixture-session-hook', namespace: 'workbench-fixture' }))
      plugin.onLoad({ filter: /.*/, namespace: 'workbench-fixture' }, () => ({ resolveDir: root, loader: 'tsx', contents: `
        import { useEffect, useSyncExternalStore } from 'react';
        let session = { token: null, sessionId: null, userId: null, orgId: null };
        const listeners = new Set();
        const getToken = async () => session.token;
        async function refresh() {
          const response = await fetch('/fixture/session', { cache: 'no-store' });
          if (!response.ok) throw new Error('fixture_session_unavailable');
          session = await response.json();
          for (const listener of listeners) listener();
        }
        window.__refreshWorkbenchFixtureSession = refresh;
        export function useAuth() {
          const current = useSyncExternalStore(listener => { listeners.add(listener); return () => listeners.delete(listener); }, () => session);
          return { getToken, isSignedIn: Boolean(current.token), isLoaded: true, sessionId: current.sessionId, userId: current.userId, orgId: current.orgId };
        }
        export function ClerkProvider({ children }) { useEffect(() => { void refresh(); }, []); return children; }
        export function SignInButton({ children }) { return children; }
        export function UserButton() { return <span>Fixture session</span>; }
      ` }))
    } }],
    stdin: { resolveDir: root, loader: 'tsx', contents: `
      import { createRoot } from 'react-dom/client';
      import { useEffect } from 'react';
      import { useQueryClient } from '@tanstack/react-query';
      import { AuthProvider } from './apps/platform/src/providers/auth';
      import { TRPCProvider } from './apps/platform/src/providers/trpc';
      import { WorkbenchApp } from './apps/platform/src/workbench/WorkbenchApp';
      import { EnvironmentConfigurationPage } from './apps/platform/src/flow/EnvironmentConfigurationPage';
      import { MarketplacePage } from './apps/platform/src/flow/MarketplacePage';
      import { BillingPage } from './apps/platform/src/flow/BillingPage';
      import { FlowContext } from './apps/platform/src/flow/context';
      function FixtureCacheProbe() {
        const client = useQueryClient();
        useEffect(() => {
          window.__seedWorkbenchFixtureCache = () => client.setQueryData(['isolated-old-scope'], 'synthetic-private-fixture');
          window.__workbenchFixtureCachePresent = () => client.getQueryData(['isolated-old-scope']) !== undefined;
          window.__workbenchFixtureQueryErrors = () => client.getQueryCache().getAll().filter(query => query.state.error).map(query => String(query.state.error));
        }, [client]);
        return null;
      }
      createRoot(document.getElementById('root')).render(<AuthProvider><TRPCProvider><FixtureCacheProbe />${options.surface === 'environment' ? '<EnvironmentConfigurationPage />' : options.surface === 'administration' ? '<FlowContext.Provider value={{ notify() {}, navigate() {}, setSelectedProposalId() {}, setProposals() {} }}><MarketplacePage /><BillingPage /></FlowContext.Provider>' : '<WorkbenchApp />'}</TRPCProvider></AuthProvider>);
    ` },
  })
  return bundle.outputFiles[0].text
}

export const workbenchFixtureHtml = '<!doctype html><html><body><main id="root"></main><script type="module" src="/fixture/workbench.js"></script></body></html>'

export type WorkbenchBrowserProofOptions = {
  baseUrl: string
  bindingId: string
  accountId: string
  objective: string
  organization: string
  tenantId: string
  workspaceId: string
  dispatchCount: () => Promise<number> | number
  revoke: () => Promise<void> | void
  restore: () => Promise<void> | void
  /** Switches the server-owned fixture session to an independently signed,
   * unauthorized tenant identity. Never sets browser authority or grants. */
  denySession?: () => Promise<void> | void
  knowledge?: { initialText: string; updatedText: string; update: () => Promise<void> }
}

/** Requires the caller's real API composition and fixture session endpoint.
 * Fails, rather than skips, when the integrated proof cannot launch Chromium. */
export async function exerciseWorkbenchBrowser(options: WorkbenchBrowserProofOptions) {
  const chromium = process.env.CHROMIUM_PATH || '/usr/bin/chromium'
  await access(chromium, constants.X_OK)
  const directory = await mkdtemp(join(tmpdir(), 'governed-workbench-browser-'))
  let browser: Awaited<ReturnType<typeof openHeadlessFixture>> | undefined
  const q = (value: string) => JSON.stringify(value)
  try {
    browser = await openHeadlessFixture(chromium, join(directory, 'profile'), `${options.baseUrl}/fixture/workbench`)
    const click = async (label: string, selector = 'button') => browser!.evaluate(`Array.from(document.querySelectorAll(${q(selector)})).find(node => node.textContent.trim() === ${q(label)})?.click()`)
    const setField = async (name: string, value: string, tag: 'input' | 'textarea' | 'select') => browser!.evaluate(`(() => {
      const node = document.querySelector(${q(`${tag}[name="${name}"]`)});
      if (!node) throw new Error('fixture_field_missing');
      Object.getOwnPropertyDescriptor(${tag === 'textarea' ? 'HTMLTextAreaElement' : tag === 'select' ? 'HTMLSelectElement' : 'HTMLInputElement'}.prototype, 'value').set.call(node, ${q(value)});
      node.dispatchEvent(new Event(${q(tag === 'select' ? 'change' : 'input')}, { bubbles: true }));
    })()`)
    const projectionReads = () => browser!.evaluate(`performance.getEntriesByType('resource').filter(entry => entry.name.includes('/api/organization-memory/projection')).length`) as Promise<number>
    const dispatchesBefore = await options.dispatchCount()
    await browser.waitFor(`document.querySelector('.wb-context')?.textContent.includes(${q(options.organization)})`)
    assert.equal(await browser.evaluate(`document.querySelector('.wb-context').textContent.includes(${q(options.tenantId)})`), true)
    if (options.knowledge) await browser.waitFor(`document.querySelector('.wb-knowledge-records')?.textContent.includes(${q(options.knowledge.initialText)})`)
    await click('Assign your Twin')
    await browser.waitFor(`document.querySelector('select[name="bindingId"]') !== null`)
    await setField('bindingId', options.bindingId, 'select')
    await setField('accountId', options.accountId, 'input')
    await setField('objective', options.objective, 'textarea')
    await click('Freeze objective')
    await browser.waitFor(`document.querySelector('.wb-twin-result')?.textContent.includes('Objective frozen for human review')`)
    assert.equal(await options.dispatchCount(), dispatchesBefore, 'proposal cannot write to the provider')
    await click('Review frozen action')
    await browser.waitFor(`document.querySelector('#review-title') !== null`)
    const reviewText = await browser.evaluate(`document.querySelector('[aria-labelledby="review-title"]').textContent`) as string
    for (const expected of [options.tenantId, options.workspaceId, options.bindingId, options.accountId, options.objective, 'suspended']) assert(reviewText.includes(expected), `review must show ${expected}`)
    assert.equal(await browser.evaluate(`Array.from(document.querySelectorAll('button')).find(node => node.textContent.includes('Approve frozen action')).disabled`), true)
    await setField('auditReason', 'Reviewed the isolated organization connection, record, action and required readback', 'textarea')
    assert.equal(await browser.evaluate(`Array.from(document.querySelectorAll('button')).find(node => node.textContent.includes('Approve frozen action')).disabled`), true)
    await browser.evaluate(`document.querySelector('.wb-review-confirm input[type="checkbox"]').click()`)
    await browser.waitFor(`Array.from(document.querySelectorAll('button')).some(node => node.textContent.includes('Approve frozen action') && !node.disabled)`)
    const readsBeforeApproval = await projectionReads()
    await click('Approve frozen action')
    await browser.waitFor(`document.querySelector('.wb-twin-result')?.textContent.includes('Action reconciled after independent readback')`)
    await browser.waitFor(`performance.getEntriesByType('resource').filter(entry => entry.name.includes('/api/organization-memory/projection')).length > ${readsBeforeApproval}`)
    await browser.waitFor(`document.querySelector('.wb-connector-list')?.textContent.includes('reconciled')`)
    assert.equal(await options.dispatchCount(), dispatchesBefore + 1)
    const readsBeforeRecovery = await projectionReads()
    await click('Recover readback')
    await browser.waitFor(`performance.getEntriesByType('resource').filter(entry => entry.name.includes('/api/organization-memory/projection')).length > ${readsBeforeRecovery}`)
    await browser.waitFor(`Array.from(document.querySelectorAll('button')).some(node => node.textContent.trim() === 'Recover readback' && !node.disabled)`)
    assert.equal(await options.dispatchCount(), dispatchesBefore + 1, 'recovery cannot repeat the provider write')
    const readsBeforeRefresh = await projectionReads()
    await click('Refresh')
    await browser.waitFor(`performance.getEntriesByType('resource').filter(entry => entry.name.includes('/api/organization-memory/projection')).length > ${readsBeforeRefresh}`)
    await browser.waitFor(`document.querySelector('.wb-connector-list')?.textContent.includes('reconciled')`)
    if (options.knowledge) {
      await options.knowledge.update()
      await click('Refresh knowledge')
      await browser.waitFor(`document.querySelector('.wb-knowledge-records')?.textContent.includes(${q(options.knowledge.updatedText)})`)
      assert.equal(await browser.evaluate(`document.querySelector('.wb-knowledge-records').textContent.includes(${q(options.knowledge.initialText)})`), false)
    }
    await options.revoke()
    await click('Refresh')
    await browser.waitFor(`document.querySelector('.wb-memory-error[role="alert"]') !== null`)
    assert.equal(await browser.evaluate(`document.querySelector('.wb-context').textContent.includes(${q(options.organization)})`), false)
    assert.equal(await browser.evaluate(`document.querySelector('.wb-connector-list') === null && document.querySelector('.wb-twin-actions') === null && document.querySelector('.wb-knowledge-records') === null`), true)
    await options.restore()
    await click('Refresh')
    await browser.waitFor(`document.querySelector('.wb-context')?.textContent.includes(${q(options.organization)})`)
    if (options.denySession) {
      await options.denySession()
      await browser.evaluate('window.__refreshWorkbenchFixtureSession()')
      await browser.waitFor(`document.querySelector('.wb-memory-error[role="alert"]') !== null`)
      assert.equal(await browser.evaluate(`document.querySelector('.wb-context').textContent.includes(${q(options.organization)})`), false)
      assert.equal(await browser.evaluate(`document.querySelector('.wb-connector-list') === null && document.querySelector('.wb-twin-actions') === null`), true)
    }
    assert.equal(await options.dispatchCount(), dispatchesBefore + 1)
    return { browser: 'isolated_chromium', humanReviewRequired: true, providerWrites: 1, freshProjectionRead: true,
      readbackRecoveryWithoutRedispatch: true, deniedScopeCleared: true, membershipRestoreObserved: true,
      sessionScopeDenial: Boolean(options.denySession), knowledgeEventRefresh: Boolean(options.knowledge), liveIdentity: false, liveProvider: false }
  } finally {
    await browser?.close()
    await rm(directory, { recursive: true, force: true })
  }
}
