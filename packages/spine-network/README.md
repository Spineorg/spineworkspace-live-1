# Spine Network

**"One Spine Network connection. The full Spine Workspace."**

Connect any AI tool to the full SpineWorkspace ecosystem through the Spine Network.

## What This Is

The `iw-spine-network` package is the established technical artifact for the
**Spine Network** public distribution boundary. One marketplace product supports
channel-specific Plugin and MCP packaging:

- **Spine Network Plugin** — MCP-backed app, focused embedded UI resources,
  workflow skills and optional templates for compatible AI hosts;
- **Spine Network MCP** — remote MCP server, optional focused MCP App UI,
  text/JSON fallback and browser Workbench launch.

- **SpineWorkspace** — company and product brand
- **SpineWorkspace Workbench** — the user-facing product surface
- **Spine Network** — single customer-facing MCP / Plugin product
- **Spine tools, Continuity Bridge, memory, capability and orchestration** —
  modular responsibilities behind the single Network connection

AI tools like Cursor, Windsurf, Claude and ChatGPT can connect to query
permitted Spine data, receive grounded context and prepare governed actions.

The Plugin's embedded UI is sandboxed by the host. It does not inspect the
host's DOM or inherit other app credentials. Other host apps participate only
through host composition, explicit delegated binding or a direct IW connector.

**Key principle:** All requests route through the Gateway — never direct database access. External AI tools get read access through the Spine's governed interface.

## Installation

A host marketplace connects to the remote server. It does not install this package:

- Production: `https://mcp.spineworkspace.com`
- Test: `https://mcp.test.spineworkspace.com`

The signed-in account is the credential. The gateway resolves the tenant.

This package is the local client for hosts that start a process, such as Cursor or Windsurf.

```bash
npm install -g iw-spine-network
npx iw-spine-network
```

## Usage

### CLI (stdio transport)

```bash
export IW_GATEWAY_URL=https://gateway.spineworkspace.com
export IW_SESSION="<session bearer from the signed-in account>"

iw-spine-network --session "$IW_SESSION"
```

`IW_API_KEY` and `--api-key` carry that same bearer for an existing MCP config.

### In your MCP config (e.g., Cursor, Windsurf)

```json
{
  "mcpServers": {
    "iw-spine-network": {
      "command": "npx",
      "args": ["-y", "iw-spine-network"],
      "env": {
        "IW_GATEWAY_URL": "https://gateway.spineworkspace.com",
        "IW_SESSION": "<session bearer from the signed-in account>"
      }
    }
  }
}
```

## Available Tools

**The remote Spine Network MCP runtime currently declares 29 ratified public
semantic tools.** All are exposed under one MCP connection, subject to
authenticated actor scope and authority.

1. `get_my_continuity`
2. `get_active_context`
3. `get_my_focus`
4. `get_context`
5. `get_changes`
6. `get_related`
7. `get_history`
8. `get_commitments`
9. `get_decisions`
10. `get_permitted_memory`
11. `get_relevant_knowledge`
12. `ask_twin`
13. `assign_twin`
14. `get_prepared_work`
15. `get_available_actions`
16. `prepare_action`
17. `get_action_plan`
18. `approve_action`
19. `store_in_spine`
20. `get_goals`
21. `get_kpis`
22. `get_signals`
23. `get_work`
24. `get_evidence`
25. `get_business_context`
26. `get_context_continuity`
27. `get_entity_detail`
28. `get_change_impact`
29. `get_impact_summary`

These tools already include continuity, bounded memory access, context,
capability discovery, prepared work and Twin-oriented operations. The broader
**Continuity Bridge** (`project_context`, `relay_state`, `handoff_agent`)
and delegated capability/ADK/orchestrator functions are currently **internal**
and do not become public merely by consolidating the product name.

**Packaging status:** The older published `iw-spine-network@1.0.0`
npm/stdio client implements 19 tools. The repository source package is now
`iw-spine-network@1.1.0` with a 29-tool client catalog; publishing and
installed-client/runtime `tools/list` parity still require independent
verification. No public release is certified by this merge.

A future public expansion beyond 29 requires scoped permission, cross-host
boundary enforcement, server-side gating, denial tests, schema/manifest/sdk
parity and real TEST evidence. Internal raw credentials or Hermes execution
internals must never be exposed as direct public tools.

Focused UI resources attach where supported. Clients without MCP App UI
support receive meaningful text/JSON.

## Architecture

```
AI Tool (Cursor/Windsurf/Claude)
  │
  ▼
IW-Spine-Network (this package)
  │
  ▼
Gateway (gateway.spineworkspace.com)
  │
  ├── Spine Service (entity queries)
  ├── Intelligence (account insights)
  ├── Knowledge (search)
  └── Governance (action proposals)
```

## Publishing

This package supplies artifacts for:

- npm as `iw-spine-network`
- Plugin marketplaces/directories as **Spine Network Plugin**
- MCP marketplaces/registries as **Spine Network MCP**
- Vercel and provider marketplaces as their channel-native
  **Spine Network** package when required

Plugin installation resolves or creates an isolated customer tenant and applies
the Customer Zero-proven reference activation profile. It never shares the
Customer Zero tenant.

## Security

- Marketplace requests use OAuth and Gateway tenant resolution. API keys are
  reserved for explicitly supported CLI/service use.
- Tenant isolation enforced at Gateway level
- Read-only by default — actions require governance review
- No direct database access — everything through the Spine

## License

UNLICENSED — SpineWorkspace proprietary
