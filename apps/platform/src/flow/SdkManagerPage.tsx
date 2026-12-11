import { useMemo, useState } from 'react'
import {
  BookOpen,
  ChevronRight,
  Copy,
  Download,
  Monitor,
  Plus,
  Server,
  Terminal,
} from 'lucide-react'
import { useFlow } from './context'
import {
  Button,
  Notice,
  PageHeader,
  Panel,
  Pill,
  SearchField,
  Tabs,
} from './ui'
import { copyText, downloadText } from './utils'
import { SDK_PACKAGES, type SdkPackage } from './developer-content'

/* ------------------------------------------------------------------ */
/*  SDK Manager Page                                                   */
/* ------------------------------------------------------------------ */

export function SdkManagerPage() {
  const { navigate, notify } = useFlow()
  const [tab, setTab] = useState('Packages')

  return (
    <div className="flow-page sdk-page">
      <PageHeader
        eyebrow="Platform SDK"
        title="SDK Manager"
        description="Discover, install, and configure the Spine Platform SDK. Distinguish published packages from contract previews."
        actions={
          <>
            <Button
              onClick={() => navigate('documentation')}
              aria-label="Open documentation"
            >
              <BookOpen size={14} /> Documentation
            </Button>
            <Button
              variant="primary"
              onClick={() => navigate('hosts')}
              aria-label="Open connected AI hosts"
            >
              <Monitor size={14} /> Connected Hosts
            </Button>
          </>
        }
      />

      <Tabs
        items={['Packages', 'Quickstart', 'MCP & Hosts']}
        active={tab}
        onChange={setTab}
      />

      {tab === 'Packages' && <SdkPackagesTab notify={notify} />}
      {tab === 'Quickstart' && <SdkQuickstartTab notify={notify} />}
      {tab === 'MCP & Hosts' && <SdkMcpHostsTab navigate={navigate} />}
    </div>
  )
}

/* ------------------------------------------------------------------ */
/*  Packages Tab                                                       */
/* ------------------------------------------------------------------ */

function SdkPackagesTab({ notify }: { notify: (m: string) => void }) {
  const [query, setQuery] = useState('')
  const [category, setCategory] = useState('All categories')
  const [expanded, setExpanded] = useState<Set<string>>(new Set())

  const categories = ['All categories', ...new Set(SDK_PACKAGES.map(p => p.category))]

  const filtered = useMemo(
    () =>
      SDK_PACKAGES.filter(p => {
        const matchesQuery = `${p.name} ${p.description} ${p.version}`
          .toLowerCase()
          .includes(query.toLowerCase())
        const matchesCategory = category === 'All categories' || p.category === category
        return matchesQuery && matchesCategory
      }),
    [query, category]
  )

  const toggle = (id: string) => {
    setExpanded(prev => {
      const next = new Set(prev)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })
  }

  const handleCopy = async (text: string, label: string) => {
    const ok = await copyText(text)
    notify(ok ? `${label} copied to clipboard` : 'Copy failed · use manual selection')
  }

  return (
    <>
      <Notice tone="warning" title="Contract previews are not published">
        Packages marked <strong>Preview</strong> are interface contracts for review.
        Only <code>iw-spine-network@1.1.0</code> is published and installable from npm.
      </Notice>

      <div className="sdk-toolbar">
        <SearchField
          value={query}
          onChange={setQuery}
          placeholder="Filter packages by name, description, or version"
        />
        <select
          value={category}
          onChange={e => setCategory(e.target.value)}
          aria-label="Package category"
        >
          {categories.map(c => (
            <option key={c}>{c}</option>
          ))}
        </select>
      </div>

      <div className="sdk-package-list">
        {filtered.map(pkg => (
          <SdkPackageRow
            key={pkg.id}
            pkg={pkg}
            open={expanded.has(pkg.id)}
            onToggle={() => toggle(pkg.id)}
            onCopy={handleCopy}
            onDownload={(filename, content) => {
              downloadText(filename, content, 'text/plain')
              notify(`Downloaded ${filename}`)
            }}
          />
        ))}
        {filtered.length === 0 && (
          <div className="inline-empty">No packages match these filters.</div>
        )}
      </div>
    </>
  )
}

function SdkPackageRow({
  pkg,
  open,
  onToggle,
  onCopy,
  onDownload,
}: {
  pkg: SdkPackage
  open: boolean
  onToggle: () => void
  onCopy: (text: string, label: string) => void
  onDownload: (filename: string, content: string) => void
}) {
  const isPublished = pkg.status === 'published'
  const installCmd = isPublished
    ? `npm install -g ${pkg.name}@${pkg.version}`
    : `# ${pkg.name} is a preview — not published to ${pkg.registry}`

  return (
    <div className={`sdk-package-row ${open ? 'open' : ''}`}>
      <button
        className="sdk-package-header"
        onClick={onToggle}
        aria-expanded={open}
        aria-controls={`sdk-panel-${pkg.id}`}
      >
        <span className="sdk-package-name">
          <code>{pkg.name}</code>
          <span className="sdk-package-version">@{pkg.version}</span>
        </span>
        <span className="sdk-package-meta">
          {isPublished ? (
            <Pill>Published</Pill>
          ) : (
            <Pill>Preview — not published</Pill>
          )}
          <span className="sdk-package-category">{pkg.category}</span>
        </span>
        <span
          className="sdk-package-chevron"
          aria-hidden="true"
          style={{ transform: open ? 'rotate(45deg)' : 'rotate(0deg)' }}
        >
          <Plus size={16} />
        </span>
      </button>

      {open && (
        <div className="sdk-package-body" id={`sdk-panel-${pkg.id}`}>
          <p className="sdk-package-description">{pkg.description}</p>

          <div className="sdk-package-detail-grid">
            <div>
              <span className="sdk-detail-label">Registry</span>
              <span>{pkg.registry}</span>
            </div>
            {pkg.tools !== undefined && (
              <div>
                <span className="sdk-detail-label">MCP tools</span>
                <span>{pkg.tools} public semantic tools</span>
              </div>
            )}
          </div>

          <div className="sdk-install-block">
            <div className="sdk-install-header">
              <Terminal size={13} />
              <span>Install</span>
              <button
                className="sdk-copy-btn"
                onClick={() => onCopy(installCmd, 'Install command')}
                aria-label="Copy install command"
              >
                <Copy size={12} />
              </button>
            </div>
            <pre className="sdk-snippet">
              <code>{installCmd}</code>
            </pre>
          </div>

          {pkg.snippet && (
            <div className="sdk-snippet-block">
              <div className="sdk-snippet-header">
                <span>Example</span>
                <div className="sdk-snippet-actions">
                  <button
                    className="sdk-copy-btn"
                    onClick={() => onCopy(pkg.snippet!, 'Snippet')}
                    aria-label="Copy snippet"
                  >
                    <Copy size={12} />
                  </button>
                  <button
                    className="sdk-copy-btn"
                    onClick={() =>
                      onDownload(
                        `${pkg.name.replace(/[@/]/g, '-')}-example.txt`,
                        pkg.snippet!
                      )
                    }
                    aria-label="Download snippet"
                  >
                    <Download size={12} />
                  </button>
                </div>
              </div>
              <pre className="sdk-snippet">
                <code>{pkg.snippet}</code>
              </pre>
            </div>
          )}
        </div>
      )}
    </div>
  )
}

/* ------------------------------------------------------------------ */
/*  Quickstart Tab                                                     */
/* ------------------------------------------------------------------ */

function SdkQuickstartTab({ notify }: { notify: (m: string) => void }) {
  const [endpoint, setEndpoint] = useState('https://gateway.spineworkspace.com')
  const [sessionVar, setSessionVar] = useState('IW_SESSION')

  const snippetCli = `# Start the stdio MCP server; your AI host calls tools over MCP
npx iw-spine-network@1.1.0 \\
  --gateway-url ${endpoint} \\
  --session "$${sessionVar}"

# The process now exposes initialize, tools/list and tools/call over stdio.`

  const snippetMcpTs = `import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js'

const client = new Client({ name: 'my-app', version: '1.0.0' })
const transport = new StreamableHTTPClientTransport(
  new URL('https://mcp.spineworkspace.com/mcp'),
  { requestInit: { headers: { Authorization: 'Bearer ' + process.env.${sessionVar} } } },
)

await client.connect(transport)
const result = await client.callTool({
  name: 'get_my_continuity',
  arguments: {},
})
console.log(result)
await client.close()`

  const snippetCurl = `# Direct HTTPS call to the gateway
curl -s "${endpoint}/api/v1/spine-network/tools/get_my_continuity" \\
  -H "Authorization: Bearer \$${sessionVar}" \\
  -H "Content-Type: application/json" \\
  -d '{"arguments":{}}'`

  const handleCopy = async (text: string, label: string) => {
    const ok = await copyText(text)
    notify(ok ? `${label} copied` : 'Copy failed')
  }

  return (
    <div className="sdk-quickstart">
      <Panel
        title="Configure your environment"
        meta="Never embed tokens in source code or configuration files"
      >
        <div className="sdk-config-form">
          <label className="sdk-field">
            <span>Gateway URL</span>
            <input
              type="url"
              value={endpoint}
              onChange={e => setEndpoint(e.target.value)}
              placeholder="https://gateway.spineworkspace.com"
            />
            <small>The public gateway is https://gateway.spineworkspace.com.</small>
          </label>
          <label className="sdk-field">
            <span>Session environment variable name</span>
            <input
              value={sessionVar}
              onChange={e => setSessionVar(e.target.value)}
              placeholder="IW_SESSION"
            />
            <small>The CLI reads the token from this environment variable.</small>
          </label>
        </div>
      </Panel>

      <SdkSnippetCard
        title="CLI"
        lang="bash"
        code={snippetCli}
        onCopy={label => handleCopy(snippetCli, label)}
      />
      <SdkSnippetCard
        title="MCP Client (TypeScript)"
        lang="typescript"
        code={snippetMcpTs}
        onCopy={label => handleCopy(snippetMcpTs, label)}
      />
      <SdkSnippetCard
        title="cURL"
        lang="bash"
        code={snippetCurl}
        onCopy={label => handleCopy(snippetCurl, label)}
      />
    </div>
  )
}

function SdkSnippetCard({
  title,
  lang,
  code,
  onCopy,
}: {
  title: string
  lang: string
  code: string
  onCopy: (label: string) => void
}) {
  return (
    <div className="sdk-snippet-card">
      <div className="sdk-snippet-card-header">
        <span>{title}</span>
        <span className="sdk-snippet-lang">{lang}</span>
        <button
          className="sdk-copy-btn"
          onClick={() => onCopy(`${title} snippet`)}
          aria-label={`Copy ${title} snippet`}
        >
          <Copy size={12} />
        </button>
      </div>
      <pre className="sdk-snippet">
        <code>{code}</code>
      </pre>
    </div>
  )
}

/* ------------------------------------------------------------------ */
/*  MCP & Hosts Tab                                                    */
/* ------------------------------------------------------------------ */

function SdkMcpHostsTab({ navigate }: { navigate: (id: string) => void }) {
  const tools = [
    { name: 'get_my_continuity', description: 'Get the governed continuity and permitted business context relevant to the authenticated actor\'s work.' },
    { name: 'get_active_context', description: 'Get the authenticated actor\'s latest active work context.' },
    { name: 'get_my_focus', description: 'Get the current work, entity, or view in focus for the authenticated actor.' },
    { name: 'get_context', description: 'Get an authorized canonical context by entity reference.' },
    { name: 'get_changes', description: 'Get material changes related to the active or referenced work context.' },
    { name: 'get_related', description: 'Get authorized relationships for a referenced canonical context.' },
    { name: 'get_history', description: 'Get governed continuity history for the active work context.' },
    { name: 'get_commitments', description: 'Get open commitments in the authenticated actor\'s permitted continuity.' },
    { name: 'get_decisions', description: 'Get relevant prior decisions in the authenticated actor\'s permitted continuity.' },
    { name: 'get_permitted_memory', description: 'Read approved organizational memory or the authenticated participant\'s personal memory.' },
    { name: 'get_relevant_knowledge', description: 'Retrieve relevant governed knowledge for a question or active work context.' },
    { name: 'ask_twin', description: 'Open an explicit Twin inquiry that inherits permitted work and business context.' },
    { name: 'assign_twin', description: 'Request a reviewable preparation artifact grounded in permitted work and business context.' },
    { name: 'get_prepared_work', description: 'List reviewable prepared work available to the authenticated actor.' },
    { name: 'get_available_actions', description: 'List currently addressable, governed actions for the active context.' },
    { name: 'prepare_action', description: 'Prepare a proposed action for governance; it does not perform the action.' },
    { name: 'get_action_plan', description: 'Get an immutable, reviewable plan or proposal by reference.' },
    { name: 'approve_action', description: 'Approve a governed action plan when the authenticated actor has approval authority.' },
    { name: 'store_in_spine', description: 'Submit consented source records for workspace review.' },
    { name: 'get_goals', description: 'Get the organization\'s current goals, objectives, and priorities from the Business Context Spine.' },
    { name: 'get_kpis', description: 'Get current KPIs, targets, and business impact metrics from the Business Context Spine.' },
    { name: 'get_signals', description: 'Get active signals, risks, and deviations requiring attention from the Business Context Spine.' },
    { name: 'get_work', description: 'Get Work items — the primary coordination unit — from the Business Context Spine.' },
    { name: 'get_evidence', description: 'Get evidence and verification records supporting the current Business Context.' },
    { name: 'get_business_context', description: 'Get the full Business Context bundle in one governed read.' },
    { name: 'get_context_continuity', description: 'Get context continuity for the actor\'s work context: baseline, delta, and salience.' },
    { name: 'get_entity_detail', description: 'Get the full attribute map for a canonical entity plus its relationship edges and provenance.' },
    { name: 'get_change_impact', description: 'Get the governed impact assessment for a change or entity.' },
    { name: 'get_impact_summary', description: 'Get ranked impact analysis across the active window.' },
  ]

  const [toolQuery, setToolQuery] = useState('')

  const filteredTools = tools.filter(
    t => `${t.name} ${t.description}`.toLowerCase().includes(toolQuery.toLowerCase())
  )

  const hosts = [
    { name: 'ChatGPT', method: 'Manifest + MCP', state: 'Not configured' },
    { name: 'Claude', method: 'MCP connector', state: 'Sample session' },
    { name: 'Gemini', method: 'Extension package', state: 'Not configured' },
    { name: 'Cursor', method: 'MCP configuration', state: 'Sample session' },
    { name: 'GitHub Copilot', method: 'Extension package', state: 'Not configured' },
    { name: 'Microsoft 365 Copilot', method: 'Declarative agent', state: 'Not configured' },
    { name: 'Windsurf', method: 'MCP configuration', state: 'Not configured' },
    { name: 'Perplexity', method: 'Connector package', state: 'Not configured' },
    { name: 'Grok', method: 'MCP configuration', state: 'Not configured' },
  ]

  return (
    <div className="sdk-mcp-hosts">
      <Panel
        title="Spine Network MCP Tools"
        meta={`${tools.length} public semantic tools exposed through the gateway`}
      >
        <div className="sdk-mcp-toolbar">
          <SearchField
            value={toolQuery}
            onChange={setToolQuery}
            placeholder="Search tools by name or description"
          />
        </div>
        <div className="sdk-mcp-table-wrap">
          <table className="f-table">
            <thead>
              <tr>
                <th>Tool</th>
                <th>Description</th>
              </tr>
            </thead>
            <tbody>
              {filteredTools.map(t => (
                <tr key={t.name}>
                  <td>
                    <code>{t.name}</code>
                  </td>
                  <td>{t.description}</td>
                </tr>
              ))}
            </tbody>
          </table>
          {filteredTools.length === 0 && (
            <div className="inline-empty">No tools match these filters.</div>
          )}
        </div>
      </Panel>

      <Panel
        title="Supported AI Hosts"
        meta="Configuration paths for verified host integrations"
      >
        <div className="sdk-host-grid">
          {hosts.map(h => (
            <div className="sdk-host-card" key={h.name}>
              <div className="sdk-host-header">
                <Server size={15} />
                <strong>{h.name}</strong>
                <Pill>{h.state}</Pill>
              </div>
              <p>{h.method}</p>
              <button
                className="f-text-link"
                onClick={() => navigate('hosts')}
              >
                Open host configuration <ChevronRight size={13} />
              </button>
            </div>
          ))}
        </div>
      </Panel>
    </div>
  )
}
