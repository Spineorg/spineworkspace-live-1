/**
 * Governed capability mappings for operational template actions.
 *
 * Shared by gateway template-instance dispatch and web TemplateManager so both
 * surfaces resolve the same semantic capability ids (G16).
 */

/** Template action `capability` aliases → workbench capability ids. */
export const TEMPLATE_ACTION_CAPABILITY_MAP: Record<string, string> = {
  "close-deal": "salesforce.account.update",
  "escalate-risk": "salesforce.account.update",
  "launch-campaign": "slack.message.send",
  "update-status": "jira.issue.create",
  "mark-won": "salesforce.account.update",
};

/** Template action `connector` aliases → workbench capability ids. */
export const TEMPLATE_CONNECTOR_CAPABILITY_MAP: Record<string, string> = {
  email: "gmail.message.send",
  calendar: "google-calendar.event.create",
  slack: "slack.message.send",
};

export interface TemplateActionCapabilityInput {
  capability?: string;
  connector?: string;
}

export function resolveTemplateActionCapability(
  action: TemplateActionCapabilityInput,
  actionId: string
): string | null {
  if (action.capability) {
    return TEMPLATE_ACTION_CAPABILITY_MAP[action.capability] ?? action.capability;
  }
  if (action.connector) {
    return TEMPLATE_CONNECTOR_CAPABILITY_MAP[action.connector] ?? null;
  }
  return TEMPLATE_ACTION_CAPABILITY_MAP[actionId] ?? null;
}
