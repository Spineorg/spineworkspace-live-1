import { ClerkProvider, useAuth } from '@clerk/react'
import { useEffect, type ReactNode } from 'react'

export const clerkPublishableKey = import.meta.env.VITE_CLERK_PUBLISHABLE_KEY?.trim() || ''
export const clerkEnabled = Boolean(clerkPublishableKey)
let tokenFactory: (() => Promise<string | null>) | null = null

export async function getSessionToken() {
  if (!tokenFactory) return null
  try { return await tokenFactory() } catch { return null }
}

function TokenBridge() {
  const { getToken, isSignedIn } = useAuth()
  useEffect(() => {
    tokenFactory = isSignedIn ? () => getToken({ template: 'spine-runtime' }) : null
    return () => { tokenFactory = null }
  }, [getToken, isSignedIn])
  return null
}

export function AuthProvider({ children }: { children: ReactNode }) {
  if (!clerkEnabled) return children
  return <ClerkProvider publishableKey={clerkPublishableKey} afterSignOutUrl={window.location.href}>
    <TokenBridge />
    {children}
  </ClerkProvider>
}
