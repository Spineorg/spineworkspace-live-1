-- Additive reviewed MCP inventory evidence. Existing tool-only snapshots remain
-- readable as empty resource/prompt inventories until their next discovery.
ALTER TABLE workspace_mcp_inventory ADD COLUMN resources_json TEXT;
ALTER TABLE workspace_mcp_inventory ADD COLUMN prompts_json TEXT;
