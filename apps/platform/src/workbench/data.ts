import { domainViews, roleDomains, type WorkbenchView } from '../../../../contracts/role-domains'

export { domainViews, roleDomains }
export type { WorkbenchView }
export const roles = Object.keys(roleDomains)
export const objectives = {
  product: [
    { id: 'grr', label: 'Gross revenue retention', target: '95%' },
    { id: 'adoption', label: 'Customer adoption', target: '80%' },
    { id: 'renewals', label: 'Renewal forecast coverage', target: '100%' },
  ],
  service: [
    { id: 'utilization', label: 'Team utilization', target: '75%' },
    { id: 'margin', label: 'Project margin', target: '35%' },
    { id: 'milestones', label: 'Delivery milestones', target: '95% on time' },
  ],
  hybrid: [
    { id: 'grr', label: 'Gross revenue retention', target: '95%' },
    { id: 'utilization', label: 'Team utilization', target: '75%' },
    { id: 'milestones', label: 'Delivery milestones', target: '95% on time' },
  ],
}
export type BusinessModel = keyof typeof objectives
