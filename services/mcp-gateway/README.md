# Spine Network MCP Server (`services/mcp-gateway`)

**Package:** `spine-mcp-gateway` (Cloudflare Worker)
**Host Binding:** `mcp.spineworkspace.com`

## Definite Use

The Spine Network MCP server. The door ChatGPT, Claude, Grok, and Devin call. It is a server, not a screen.

### Core Responsibilities
- Cloudflare Worker hosting the MCP server protocol endpoint.
- Front door for external AI hosts (ChatGPT, Claude, Cursor, Devin, Grok).
- Exposes exactly the 29 public semantic MCP tools.
- Authenticates incoming host requests with real Descope RS256 JWKS tokens.
- Routes execution through Hermes orchestration and enforces fail-closed Governance checks.
