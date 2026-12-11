-- HubSpot companies normalize as Account. HubSpot deals normalize as Opportunity.
-- spine.write_entity rejects both until the fortress check includes them.
-- Existing rows are unchanged. This only widens what a new write may store.

ALTER TABLE spine.entities DROP CONSTRAINT IF EXISTS entities_entity_type_check;

ALTER TABLE spine.entities ADD CONSTRAINT entities_entity_type_check
  CHECK (entity_type IN (
    'Organization', 'Workspace', 'Person', 'Team', 'Process', 'Project',
    'Objective', 'Outcome', 'Asset', 'Knowledge', 'Decision', 'Policy',
    'Capability', 'Signal', 'Memory', 'Conversation', 'Meeting',
    'Account', 'Opportunity'
  ));
