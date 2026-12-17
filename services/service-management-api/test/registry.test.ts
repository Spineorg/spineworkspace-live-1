import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { describe, expect, it, vi } from 'vitest'
import { createApp } from '../src/index'

type Entry = { method: string; path: string; access: string; scope: string | null; fields: string[]; screens: string[] }
const read = (path: string) => readFileSync(fileURLToPath(new URL('../../../' + path, import.meta.url).href), 'utf8')
const registry = JSON.parse(read('contracts/service-management-endpoints.json')) as {
  version: string; contract: string; endpoints: Entry[]
}
const route = (e: Pick<Entry, 'method'|'path'>) => e.method + ' ' + e.path

describe('Service Management endpoint registry', () => {
  it('names each Worker operation once and records the actual API version', async () => {
    const app = createApp()
    const routes = app.routes.filter(r => r.method !== 'ALL' && r.path !== '*')
    const health = await app.request('/health', {}, { ENVIRONMENT: 'production' })
    expect((await health.json() as {schemaVersion:string}).schemaVersion).toBe(registry.contract)
    expect(registry.version).toBe('endpoint-registry.v1')
    expect(registry.endpoints.map(route).sort()).toEqual([...new Set(routes.map(route))].sort())
  })

  it('links every screen to source and every entry to output fields', () => {
    const ui = read('apps/platform/src/service-management/App.tsx') // Platform owns the screens; the standalone app is a wrapper
    const screens = [...ui.matchAll(/\{ id: "([a-z-]+)", label:/g)].map(m => m[1])
    expect(screens.length).toBeGreaterThan(0)
    expect([...new Set(registry.endpoints.flatMap(e => e.screens))].sort()).toEqual(screens.sort())
    for (const entry of registry.endpoints) {
      expect(entry.fields.length, route(entry)).toBeGreaterThan(0)
      expect(['public','workspace','operator','mixed']).toContain(entry.access)
      if (entry.method === 'POST') expect(entry.access).toBe('operator')
      if (entry.access === 'public') expect(entry.scope).toBeNull()
      else expect(entry.scope).toMatch(/^service-management\./)
    }
  })

  it('rejects unsigned requests to workspace and operator routes before any external call', async () => {
    const fetch = vi.fn(async () => { throw Error('No external calls expected') })
    const app = createApp({ fetch })
    for (const e of registry.endpoints.filter(e => ['workspace','operator'].includes(e.access))) {
      const post = e.method === 'POST'
      const res = await app.request(e.path.replace(':id','test'), {
        method: e.method, ...(post ? { headers: { 'content-type':'application/json' }, body:'{}' } : {})
      }, { ENVIRONMENT: 'production' })
      expect(res.status, route(e)).toBe(401)
    }
    expect(fetch).not.toHaveBeenCalled()
  })
})
