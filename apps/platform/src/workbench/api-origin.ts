const compatibilityOrigin = import.meta.env.DEV && typeof window !== 'undefined'
  ? window.location.pathname.startsWith('/__preview/workspace')
    || window.location.pathname.startsWith('/__preview/platform')
    ? `${window.location.origin}/__preview/platform`
    : window.location.port === '3002'
      ? `${window.location.protocol}//${window.location.hostname}:3001`
      : ''
  : ''

// REST, tRPC and readiness share an explicitly configured Platform origin.
// Otherwise Platform uses its current origin, while Workspace uses the
// Platform development server directly or through the one-port preview proxy.
export const workbenchPlatformUrl = (import.meta.env.VITE_PLATFORM_API_URL || compatibilityOrigin).replace(/\/$/, '')
