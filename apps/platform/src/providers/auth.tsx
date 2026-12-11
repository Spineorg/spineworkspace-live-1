import { ClerkProvider, UserButton, useAuth } from '@clerk/react'
import { useEffect, type ReactNode } from 'react'

export const clerkPublishableKey = import.meta.env.VITE_CLERK_PUBLISHABLE_KEY?.trim() || ''
export const clerkEnabled = Boolean(clerkPublishableKey)

let sessionTokenFactory: (() => Promise<string | null>) | null = null

export async function getSessionToken() {
  if (!sessionTokenFactory) return null
  try {
    return await sessionTokenFactory()
  } catch {
    return null
  }
}

function SessionTokenBridge() {
  const { getToken, isSignedIn } = useAuth()
  useEffect(() => {
    sessionTokenFactory = isSignedIn
      ? () => getToken({ template: 'spine-runtime' })
      : null
    return () => { sessionTokenFactory = null }
  }, [getToken, isSignedIn])
  return null
}

export function AuthProvider({ children }: { children: ReactNode }) {
  if (!clerkEnabled) return children
  return <ClerkProvider publishableKey={clerkPublishableKey} afterSignOutUrl={`${window.location.origin}${window.location.pathname}#/welcome`}>
    <SessionTokenBridge />
    {children}
  </ClerkProvider>
}

export function SessionAvatar({ fallback }: { fallback: ReactNode }) {
  if (!clerkEnabled) return fallback
  return <span className="session-avatar"><UserButton /></span>
}
