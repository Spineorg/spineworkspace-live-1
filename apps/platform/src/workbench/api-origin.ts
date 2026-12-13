const compatibilityOrigin = import.meta.env.DEV && typeof window !== 'undefined' && window.location.port === '3001'
  ? 'http://localhost:3000'
  : ''

// REST, tRPC and readiness share an explicitly configured Platform origin.
// Otherwise the unified app uses its current origin; only the compatibility
// Workbench on port 3001 defaults to the local Platform on port 3000.
export const workbenchPlatformUrl = (import.meta.env.VITE_PLATFORM_API_URL || compatibilityOrigin).replace(/\/$/, '')
