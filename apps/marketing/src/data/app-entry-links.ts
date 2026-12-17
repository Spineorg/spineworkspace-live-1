type ProductApp = 'platform' | 'workspace'

const developmentPaths: Record<ProductApp, string> = {
  platform: '/__preview/platform/',
  workspace: '/__preview/workspace/',
}

export function getProductAppHref(app: ProductApp): string | null {
  if (import.meta.env.DEV && typeof window !== 'undefined') {
    const url = new URL(developmentPaths[app], window.location.origin)
    url.search = ''
    url.hash = app === 'platform' ? '/login' : ''
    return url.href
  }

  const configuredUrl = app === 'platform'
    ? import.meta.env.VITE_PLATFORM_APP_URL
    : import.meta.env.VITE_WORKSPACE_APP_URL

  if (!configuredUrl?.trim()) return null

  try {
    const url = new URL(configuredUrl)
    if (url.protocol !== 'https:') return null
    if (app === 'platform' && !url.hash) url.hash = '/login'
    return url.href
  } catch {
    return null
  }
}
