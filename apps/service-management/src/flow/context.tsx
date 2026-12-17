import { createContext, useContext, type ReactNode } from 'react'
import type { RuntimeProfile } from '../../contracts/auth'

export type FlowContextValue = {
  notify: (message: string) => void
  profile: RuntimeProfile
  setProfile: (profile: RuntimeProfile) => void
}

const FlowContext = createContext<FlowContextValue | null>(null)

export function FlowContextProvider({ children, value }: { children: ReactNode; value: FlowContextValue }) {
  return <FlowContext.Provider value={value}>{children}</FlowContext.Provider>
}

export function useFlow() {
  const value = useContext(FlowContext)
  if (!value) throw new Error('useFlow requires FlowContextProvider')
  return value
}
