import { ClerkProvider, UserButton, useAuth } from '@clerk/react'
import { Fragment, useEffect, useSyncExternalStore, type ReactNode } from 'react'

export const clerkPublishableKey = import.meta.env.VITE_CLERK_PUBLISHABLE_KEY?.trim() || ''
export const clerkEnabled = Boolean(clerkPublishableKey)

let sessionTokenFactory: (() => Promise<string | null>) | null = null
let sessionRevision = 0
const sessionListeners = new Set<() => void>()

/** A browser session boundary, never a grant of tenant or provider authority. */
export function subscribeSessionChanges(listener: () => void) {
  sessionListeners.add(listener)
  return () => { sessionListeners.delete(listener) }
}

export function useSessionRevision() {
  return useSyncExternalStore(subscribeSessionChanges, () => sessionRevision, () => 0)
}

function sessionChanged() {
  sessionRevision++
  for (const listener of sessionListeners) listener()
}

export async function getSessionToken() {
  if (!sessionTokenFactory) return null
  try {
    return await sessionTokenFactory()
  } catch {
    return null
  }
}

function SessionTokenBridge() {
  const { getToken, isSignedIn, sessionId, userId, orgId } = useAuth()
  useEffect(() => {
    sessionTokenFactory = isSignedIn
      ? () => getToken({ template: 'spine-runtime' })
      : null
    sessionChanged()
    return () => { sessionTokenFactory = null; sessionChanged() }
  }, [getToken, isSignedIn, sessionId, userId, orgId])
  return null
}

function SessionBoundary({ children }: { children: ReactNode }) {
  const revision = useSessionRevision()
  return <Fragment key={revision}>{children}</Fragment>
}

export function AuthProvider({ children }: { children: ReactNode }) {
  if (!clerkEnabled) return children
  return <ClerkProvider publishableKey={clerkPublishableKey} afterSignOutUrl={`${window.location.origin}${window.location.pathname}#/welcome`}>
    <SessionTokenBridge />
    <SessionBoundary>{children}</SessionBoundary>
  </ClerkProvider>
}

export function SessionAvatar({ fallback }: { fallback: ReactNode }) {
  if (!clerkEnabled) return fallback
  return <span className="session-avatar"><UserButton /></span>
}
