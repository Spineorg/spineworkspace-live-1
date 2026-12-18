# Spine Network for Claude Desktop

Canonical Spine Workspace host plugin for **Spine Network for Claude Desktop** (`claude-desktop`).

## Contract

- **MCP server key:** `spinenetworkMCP`
- **Endpoint:** `https://mcp.spineworkspace.com/mcp`
- **Transport:** `stdio`
- **Authentication:** One Auth OAuth2 (`https://auth.spineworkspace.com`, audience `spine-runtime`)
- **Public tool surface:** Ratified 29 semantic tools (`services/mcp-connector/contracts/public-tools.json`)
- **Evidence posture:** Declared configuration only (`Discovery != Eligibility`; no credentials stored in plugin files)

## Required parameters (Rule R27)

- `SPINEWORKSPACE_MCP_URL` (`https://mcp.spineworkspace.com`)
- `SPINEWORKSPACE_TENANT_ID`
- `SPINEWORKSPACE_ORGANIZATION_ID`
- `SPINEWORKSPACE_CLIENT_ID`
- `SPINEWORKSPACE_ACCOUNT_ID` (optional)

## Files

- `plugin.json`
- `claude_desktop_config.json`
