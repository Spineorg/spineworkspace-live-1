# Spine Network for Grok & Grok Build

Canonical Spine Workspace host plugin for **Spine Network for Grok & Grok Build** (`grok`).

## Contract

- **MCP server key:** `spinenetworkMCP`
- **Endpoint:** `https://mcp.spineworkspace.com/mcp`
- **Transport:** `streamable-http`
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
- `config.toml`
