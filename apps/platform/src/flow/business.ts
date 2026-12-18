import type { BusinessObjective, EntryIntent, OnboardingInput } from '../../contracts/platform'
import { resolveBusinessRole } from './workbench'

export const entryIntents: { id: EntryIntent; title: string; audience: string; description: string; destination: string }[] = [
  { id: 'platform', title: 'Platform first', audience: 'CTO · Integration architect · Administrator · Developer', description: 'Integrate systems, build intelligence, and expose governed context through APIs and MCP.', destination: 'Guided organization onboarding' },
  { id: 'workspace', title: 'Workspace first', audience: 'Founder · Business leader · Sales · Customer Success', description: 'Enter a unified working environment with your organization’s authorized business context.', destination: 'Workspace handoff' },
  { id: 'ai-host', title: 'AI host first', audience: 'ChatGPT · Claude · Cursor · Supported hosts', description: 'Connect Spine Network MCP for persistent business context, continuity, and governed actions.', destination: 'Host connection and tenant MCP Pool' },
  { id: 'invitation', title: 'Organization invitation', audience: 'Employee · Team member · Invited collaborator', description: 'Inherit authorized integrations, business context, capabilities, and your role-specific workspace.', destination: 'Review invitation' },
]

export const objectivesByModel: Record<OnboardingInput['businessModel'], BusinessObjective[]> = {
  product: [
    { id: 'grr', label: 'Gross revenue retention', target: '95%' },
    { id: 'adoption', label: 'Customer adoption', target: '80%' },
    { id: 'renewals', label: 'Renewal forecast coverage', target: '100%' },
    { id: 'expansion', label: 'Expansion pipeline', target: '20% growth' },
  ],
  service: [
    { id: 'utilization', label: 'Team utilization', target: '75%' },
    { id: 'margin', label: 'Project margin', target: '35%' },
    { id: 'milestones', label: 'Delivery milestones', target: '95% on time' },
    { id: 'satisfaction', label: 'Customer satisfaction', target: '4.8 / 5' },
  ],
  hybrid: [
    { id: 'grr', label: 'Gross revenue retention', target: '95%' },
    { id: 'adoption', label: 'Customer adoption', target: '80%' },
    { id: 'utilization', label: 'Team utilization', target: '75%' },
    { id: 'milestones', label: 'Delivery milestones', target: '95% on time' },
  ],
}

export const initialOnboardingInput: OnboardingInput = {
  organization: 'Example Technologies', businessModel: 'product', industry: 'Technology & Software', role: 'Founder Ops',
  workspace: 'Revenue', environment: 'Production', operatingProfile: 'Business Operations', focus: 'Platform Control Plane', requestedProfile: 'external',
  objectives: objectivesByModel.product.slice(0, 3), applications: ['salesforce', 'hubspot', 'slack', 'stripe'], entryIntent: 'platform',
}

export function readEntryIntent(): EntryIntent {
  try { return sessionStorage.getItem('spine-entry-intent') as EntryIntent || 'platform' } catch { return 'platform' }
}
export function saveEntryIntent(intent: EntryIntent) {
  try { sessionStorage.setItem('spine-entry-intent', intent) } catch { /* Session storage is optional. */ }
}
export function readOnboardingInput(): OnboardingInput {
  try {
    const value = localStorage.getItem('spine-onboarding-input')
    const input: OnboardingInput = value ? { ...initialOnboardingInput, ...JSON.parse(value) } : { ...initialOnboardingInput, entryIntent: readEntryIntent() }
    // Drafts saved before the business role catalogue may carry a legacy role name.
    return { ...input, role: resolveBusinessRole(input.role) }
  } catch { return { ...initialOnboardingInput, entryIntent: readEntryIntent() } }
}
export function saveOnboardingInput(input: OnboardingInput) {
  try { localStorage.setItem('spine-onboarding-input', JSON.stringify(input)) } catch { /* Local persistence is optional. */ }
}
