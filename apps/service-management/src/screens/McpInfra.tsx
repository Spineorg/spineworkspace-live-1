import { useState } from "react";
import { useOutcome } from "../data/context";
import { DataTable, Notice, PageHeader, Panel, SearchField } from "../ui";
import { GateNotice, Screen } from "./shared";

export function McpInfraScreen() {
  const { outcome: mcpOutcome } = useOutcome((client) => client.mcpRegistry());
  const { outcome: infraOutcome } = useOutcome((client) => client.infraRegistries());
  const [exposure, setExposure] = useState("");
  const [query, setQuery] = useState("");

  const mcp = mcpOutcome?.ok ? mcpOutcome.data : null;
  const infra = infraOutcome?.ok ? infraOutcome.data : null;

  const filteredServers = (mcp?.servers ?? []).filter((server) =>
    (!exposure || server.exposure === exposure) &&
    [server.id, server.title, server.servicePath, server.exposure, server.portability, server.authScheme]
      .join(" ")
      .toLowerCase()
      .includes(query.trim().toLowerCase()),
  );

  return (
    <Screen route="mcp-infra" outcome={mcpOutcome}>
      <PageHeader
        title="MCP & Infra"
        description="Declared MCP servers, AI host plugins, governed connectors, skills, agents, and infrastructure estate registries. Declarations remain separate from live runtime observation."
      />
      {mcpOutcome && !mcpOutcome.ok && <GateNotice gate={mcpOutcome.gate} subject="MCP registry declarations" />}
      {infraOutcome && !infraOutcome.ok && <GateNotice gate={infraOutcome.gate} subject="infrastructure registries" />}
      <Notice title="Declared control-plane registries">
        Public host plugins bind exclusively to parameterized <code>spinenetworkMCP</code> (29 ratified tools, One Auth OAuth2). Internal MCP servers, host discovery, and connector catalogs never grant execution authority without tenant authorization and readback.
      </Notice>
      {infra && (
        <Panel
          title="Phase 0/1 Registry Summary"
          meta={`${infra.primaryRuntime} primary · ${infra.fortressDatabase} truth · ${infra.identity} identity`}
          state="declared"
        >
          <DataTable
            headers={["Plane", "Declared Inventory", "Governance / Evidence State"]}
            rows={[
              [
                <span className="primary-cell"><strong>Infrastructure Estate</strong><code>config/infrastructure/estate.json</code></span>,
                `${infra.estate.services} services · ${infra.estate.applications} apps · ${infra.estate.portableSurfaces} portable · ${infra.estate.repositories} repos`,
                `declared_only (${infra.operationalStores.join(", ")})`,
              ],
              [
                <span className="primary-cell"><strong>MCP Servers</strong><code>config/mcp/registry.json</code></span>,
                `${infra.mcp.firstPartyServers} first-party (${infra.mcp.publicEdgeServers} public edge, ${infra.mcp.internalServers} internal) · ${infra.mcp.externalGlobalServers} external`,
                `${infra.mcp.ratifiedPublicTools} ratified public tools · declared_only`,
              ],
              [
                <span className="primary-cell"><strong>AI Host Plugins</strong><code>plugins/registry.json</code></span>,
                `${infra.plugins.hostPlugins} host bundles (Claude, Cursor, Antigravity, ChatGPT, Codex, Gemini, VS Code, Windsurf, OpenCode, Kimi, Grok, Generic)`,
                `${infra.plugins.publishedCount} published · Discovery != Eligibility`,
              ],
              [
                <span className="primary-cell"><strong>Connectors</strong><code>config/connectors/registry.json</code></span>,
                `${infra.connectors.governedConnectors} governed · ${infra.connectors.mappingOnlyProviders} mapping-only · ${infra.connectors.discoveredObjectModelsTotal} object models`,
                `${infra.connectors.liveConnectionsObserved} live observed · rovoBound=${String(infra.connectors.rovoBound)}`,
              ],
              [
                <span className="primary-cell"><strong>Skills</strong><code>config/skills/registry.json</code></span>,
                `${infra.skills.totalSkillsAcrossPlanes} total (${infra.skills.governedAgentSkills} governed agent skills, ${infra.skills.runtimeSubstrateSkills} substrate skills, ${infra.skills.runtimeSkillPacks} packs)`,
                `${infra.skills.agentSkillBindings} verified agent bindings`,
              ],
              [
                <span className="primary-cell"><strong>Agents</strong><code>config/agents/registry.json</code></span>,
                `${infra.agents.canonicalAgents} canonical (${infra.agents.coordinator} coordinator, ${infra.agents.domain} domain, ${infra.agents.platform} platform) + ${infra.agents.externalRuntimeAgents} Python ADK`,
                `selfApprovalBlocked=${String(infra.agents.selfApprovalBlocked)} · declared_only`,
              ],
            ]}
          />
        </Panel>
      )}
      {mcp && (
        <>
          <Panel
            title="First-party MCP servers"
            meta={`${filteredServers.length} of ${mcp.servers.length} declared · public edge ${mcp.publicServerKey}`}
            state="declared"
          >
            <div className="service-toolbar">
              <SearchField value={query} onChange={setQuery} placeholder="Filter MCP servers by ID, path, portability or auth" />
              <select aria-label="Filter MCP exposure" value={exposure} onChange={(event) => setExposure(event.target.value)}>
                <option value="">All exposures</option>
                <option value="public_edge">Public edge</option>
                <option value="internal_control_plane">Internal control plane</option>
                <option value="engineering_dev">Engineering dev</option>
              </select>
            </div>
            <DataTable
              headers={["Server", "Exposure", "Portability", "Auth", "State"]}
              rows={filteredServers.map((server) => [
                <span className="primary-cell" data-mcp-server-id={server.id}>
                  <strong>{server.title}</strong>
                  <code>{server.servicePath}</code>
                </span>,
                server.exposure.replace(/_/g, " "),
                server.portability.replace(/_/g, " "),
                server.authScheme,
                server.observation,
              ])}
            />
          </Panel>
          <Panel
            title="AI Host Plugins"
            meta={`${mcp.hostPlugins.length} bundles targeting ${mcp.publicServerKey}`}
            state="declared"
          >
            <DataTable
              headers={["Host Plugin", "Format", "Transport", "Directory", "Published"]}
              rows={mcp.hostPlugins.map((plugin) => [
                <span className="primary-cell" data-plugin-id={plugin.id}>
                  <strong>{plugin.displayName}</strong>
                  <code>{plugin.id}</code>
                </span>,
                plugin.installFormat,
                plugin.transport,
                <code>{plugin.directory}</code>,
                plugin.published ? "Yes" : "Declared only",
              ])}
            />
          </Panel>
        </>
      )}
    </Screen>
  );
}
