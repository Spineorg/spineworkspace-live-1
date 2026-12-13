// Embedded Workbench and its compatibility wrapper use the Platform's one
// session bridge. A second module-local factory left embedded reads unauthenticated.
export { AuthProvider, clerkEnabled, clerkPublishableKey, getSessionToken, useSessionRevision } from '../providers/auth'
