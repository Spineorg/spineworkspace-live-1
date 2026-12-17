export async function getSessionToken() {
  try {
    return sessionStorage.getItem('spine-session-token') || null
  } catch {
    return null
  }
}

export function saveSessionToken(token: string) {
  sessionStorage.setItem('spine-session-token', token)
}

export function clearSessionToken() {
  sessionStorage.removeItem('spine-session-token')
}
