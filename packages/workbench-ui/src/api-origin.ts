const configuredOrigin = import.meta.env.VITE_PLATFORM_API_URL?.trim()

// In the one-port preview, both frontends reach Platform on the same origin.
// A direct Workspace development server uses the separate Platform process.
const developmentOrigin = import.meta.env.DEV
  ? import.meta.env.BASE_URL === '/__preview/workspace/'
    ? '/__preview/platform'
    : `${window.location.protocol}//${window.location.hostname}:3001`
  : ''

export const platformUrl = (configuredOrigin || developmentOrigin).replace(/\/$/, '')
