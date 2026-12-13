const compatibilityOrigin = import.meta.env.DEV && typeof window !== 'undefined' && window.location.port === '3001'
  ? 'http://localhost:3000'
  : ''

// The unified app always uses its current origin. Only the standalone
// compatibility Workbench on port 3001 defaults to the Platform on port 3000.
export const workbenchPlatformUrl = (import.meta.env.VITE_PLATFORM_API_URL || compatibilityOrigin).replace(/\/$/, '')
