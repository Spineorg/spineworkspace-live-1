// Read-only Cloudflare API client. The deploy tool only reads through this client; every change to
// Cloudflare goes through wrangler. Tests replace the whole client with a fake.
//
// Token scopes (all read-only):
//   Account › Workers Scripts › Read   deployments, versions, scripts list, schedules, custom domains
//   Zone    › Workers Routes  › Read   zone routes (all zones of the account)
//   Zone    › Zone            › Read   zone lookup
// wrangler itself needs Account › Workers Scripts › Edit to upload and deploy versions.

export class CloudflareApiError extends Error {
  constructor(method, path, status, errors) {
    const detail = (errors ?? []).map(error => `${error.code ?? '?'} ${error.message ?? ''}`.trim()).join('; ')
    super(`Cloudflare API ${method} ${path} returned HTTP ${status}${detail ? `: ${detail}` : ''}`)
    this.name = 'CloudflareApiError'
    this.status = status
    this.errors = errors ?? []
  }
}

export function createCloudflareClient({ accountId, token, fetch: fetchImpl = globalThis.fetch, baseUrl = 'https://api.cloudflare.com/client/v4' }) {
  if (!accountId || !token) throw new Error('createCloudflareClient needs accountId and token')
  const account = `/accounts/${encodeURIComponent(accountId)}`

  async function request(path, query = {}) {
    const url = new URL(`${baseUrl}${path}`)
    for (const [key, value] of Object.entries(query)) if (value !== undefined && value !== null) url.searchParams.set(key, String(value))
    let response
    try {
      response = await fetchImpl(url, { headers: { authorization: `Bearer ${token}`, accept: 'application/json' } })
    } catch (error) {
      throw new CloudflareApiError('GET', path, 0, [{ message: error.message }])
    }
    let body = null
    try { body = await response.json() } catch { body = null }
    if (!response.ok || body?.success === false) throw new CloudflareApiError('GET', path, response.status, body?.errors)
    return body
  }

  // Follows page-based pagination (result_info.total_pages, or total_count with per_page).
  async function list(path, query = {}) {
    const items = []
    for (let page = 1; page <= 100; page++) {
      const body = await request(path, page === 1 ? query : { ...query, page })
      const result = Array.isArray(body?.result) ? body.result : []
      items.push(...result)
      const info = body?.result_info ?? {}
      const pages = info.total_pages ?? (info.total_count && info.per_page ? Math.ceil(info.total_count / info.per_page) : 1)
      if (page >= pages || result.length === 0) break
    }
    return items
  }

  const script = name => `${account}/workers/scripts/${encodeURIComponent(name)}`

  return {
    // Newest first; the first deployment is the one serving traffic. null when the Worker does not exist.
    async getDeployments(name) {
      try {
        const body = await request(`${script(name)}/deployments`)
        return Array.isArray(body?.result?.deployments) ? body.result.deployments : []
      } catch (error) {
        if (error.status === 404) return null
        throw error
      }
    },
    async getVersion(name, versionId) {
      try {
        return (await request(`${script(name)}/versions/${encodeURIComponent(versionId)}`)).result ?? null
      } catch (error) {
        if (error.status === 404) return null
        throw error
      }
    },
    // The script summary carries the Durable Object migration tag Wrangler compares against.
    async getScript(name) {
      const scripts = await list(`${account}/workers/scripts`)
      return scripts.find(entry => entry.id === name) ?? null
    },
    async getSchedules(name) {
      const body = await request(`${script(name)}/schedules`)
      return Array.isArray(body?.result?.schedules) ? body.result.schedules : []
    },
    async listWorkerDomains(query = {}) {
      return list(`${account}/workers/domains`, query)
    },
    async listZones() {
      return list('/zones', { 'account.id': accountId, per_page: 50 })
    },
    async listZoneRoutes(zoneId) {
      const body = await request(`/zones/${encodeURIComponent(zoneId)}/workers/routes`)
      return Array.isArray(body?.result) ? body.result : []
    },
  }
}

// Turns a deployment from the API into the record form: [{ versionId, percentage }].
export function deploymentVersions(deployment) {
  return (deployment?.versions ?? []).map(entry => ({ versionId: entry.version_id, percentage: Number(entry.percentage) }))
}

export function sameTraffic(a, b) {
  const key = list => [...list].map(entry => `${entry.versionId}@${Number(entry.percentage)}`).sort().join(',')
  return key(a) === key(b)
}
