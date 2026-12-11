import { useState, type FormEvent } from "react";
import {
  Plus,
  Copy,
  Download,
  FileJson,
  ShieldCheck,
  AlertCircle,
} from "lucide-react";
import { trpc } from "../providers/trpc";
import { useFlow } from "./context";
import {
  Button,
  DataTable,
  Evidence,
  Field,
  Modal,
  Notice,
  PageHeader,
  Panel,
  SearchField,
} from "./ui";
import { copyText, downloadText } from "./utils";

const DOMAINS = ["All domains", "CRM", "Revenue", "Platform"];

function SchemaStyles() {
  return (
    <style>{`
      .schema-page { font-family: 'IBM Plex Sans', -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif; font-size: 16px; line-height: 1.5; }
      .schema-page .schema-label { font-size: 11px; font-weight: 600; letter-spacing: 0.04em; text-transform: uppercase; color: var(--muted); }
      .schema-page .schema-caption { font-size: 12px; color: var(--secondary); }
      .schema-page .schema-monospace { font-family: 'IBM Plex Mono', ui-monospace, SFMono-Regular, Consolas, monospace; font-size: 11px; }
      .schema-toolbar { display: flex; align-items: center; gap: 10px; margin-bottom: 16px; flex-wrap: wrap; }
      .schema-toolbar .f-search { flex: 1; min-width: 220px; max-width: 420px; }
      .schema-toolbar select { padding: 7px 26px 7px 10px; border: 1px solid var(--border); border-radius: 7px; background: white; color: var(--secondary); font-size: 12px; font-family: 'IBM Plex Sans', sans-serif; }
      .schema-table-wrap { margin: -13px; }
      .schema-row-toggle { width: 28px; height: 28px; display: inline-grid; place-items: center; border: 1px solid var(--border); border-radius: 6px; background: white; color: var(--primary); transition: transform .2s ease, background .15s; }
      .schema-row-toggle:hover:not(:disabled) { background: var(--primary-soft); }
      .schema-row-toggle[aria-expanded="true"] { transform: rotate(45deg); }
      .schema-version-timeline { display: grid; gap: 10px; padding: 14px 0; }
      .schema-version-card { border: 1px solid var(--border); border-radius: 8px; background: #FAFCFF; overflow: hidden; }
      .schema-version-header { display: flex; align-items: center; gap: 12px; padding: 10px 12px; border-bottom: 1px solid var(--border); background: white; }
      .schema-version-header strong { color: var(--navy); font-size: 13px; }
      .schema-version-header code { color: var(--muted); font-size: 10px; }
      .schema-version-body { padding: 12px; }
      .schema-field-table { width: 100%; border-collapse: collapse; text-align: left; font-size: 12px; margin-bottom: 12px; }
      .schema-field-table th { padding: 7px 9px; border-bottom: 1px solid var(--border); background: #FBFCFE; color: var(--muted); font-size: 10px; font-weight: 600; letter-spacing: .04em; text-transform: uppercase; }
      .schema-field-table td { padding: 7px 9px; border-bottom: 1px solid #EDF1F6; color: #3E5E76; vertical-align: top; }
      .schema-field-table tr:last-child td { border-bottom: 0; }
      .schema-json-block { max-width: 100%; padding: 12px; overflow: auto; border: 1px solid #174A7C; border-radius: 7px; background: var(--navy); color: #B9DDF5; font-family: 'IBM Plex Mono', ui-monospace, SFMono-Regular, Consolas, monospace; font-size: 11px; line-height: 1.6; white-space: pre-wrap; overflow-wrap: anywhere; }
      .schema-actions-row { display: flex; align-items: center; gap: 8px; margin-top: 10px; }
      .schema-empty { padding: 36px 14px; color: var(--muted); text-align: center; font-size: 13px; }
      .schema-error { display: flex; align-items: center; gap: 8px; padding: 12px; border: 1px solid #FECDD3; border-radius: 8px; background: var(--denied-bg); color: var(--denied); font-size: 12px; }
      .schema-loading { display: flex; align-items: center; gap: 10px; padding: 36px 14px; color: var(--muted); justify-content: center; font-size: 13px; }
      .enterprise-badge { display: inline-flex; align-items: center; gap: 5px; padding: 2px 7px; border-radius: 4px; font-size: 10px; font-weight: 600; }
      .enterprise-badge-domain { background: var(--primary-soft); color: var(--primary); }
      .enterprise-badge-compat-backward { background: var(--healthy-bg); color: var(--healthy); }
      .enterprise-badge-compat-forward { background: var(--pending-bg); color: var(--pending); }
      .enterprise-badge-compat-full { background: var(--primary-soft); color: var(--primary); }
      .enterprise-badge-compat-none { background: var(--denied-bg); color: var(--denied); }
      .schema-detail-grid { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 10px; margin-bottom: 12px; }
      .schema-detail-item { display: grid; gap: 2px; }
      .schema-detail-item dt { color: var(--muted); font-size: 10px; }
      .schema-detail-item dd { margin: 0; color: var(--navy); font-size: 12px; font-weight: 500; }
    `}</style>
  );
}

function CompatBadge({ compatibility }: { compatibility: string }) {
  const tone =
    compatibility === "backward"
      ? "backward"
      : compatibility === "forward"
      ? "forward"
      : compatibility === "full"
      ? "full"
      : "none";
  return (
    <span className={`enterprise-badge enterprise-badge-compat-${tone}`}>
      {compatibility}
    </span>
  );
}

function SchemaVersionCard({
  version,
}: {
  version: {
    version: string;
    checksum: string;
    compatibility: string;
    createdAt: string;
    changeSummary: string;
    fields: { name: string; type: string; required: boolean; description: string }[];
    sampleJson: string;
    name: string;
  };
}) {
  const [expanded, setExpanded] = useState(false);
  const { notify } = useFlow();

  const handleCopy = async () => {
    const copied = await copyText(version.sampleJson);
    notify(copied ? `Copied ${version.name} v${version.version} sample JSON` : 'Copy failed · use manual selection');
  };

  return (
    <div className="schema-version-card">
      <button
        className="schema-version-header"
        onClick={() => setExpanded((v) => !v)}
        aria-expanded={expanded}
        style={{
          width: "100%",
          border: 0,
          background: "transparent",
          textAlign: "left",
          cursor: "pointer",
        }}
      >
        <span
          className={`schema-row-toggle ${expanded ? "expanded" : ""}`}
          aria-hidden="true"
        >
          <Plus size={14} />
        </span>
        <strong>v{version.version}</strong>
        <CompatBadge compatibility={version.compatibility} />
        <code className="schema-monospace">{version.checksum}</code>
        <span className="schema-caption" style={{ marginLeft: "auto" }}>
          {version.createdAt.slice(0, 10)}
        </span>
      </button>
      {expanded && (
        <div className="schema-version-body">
          <p className="schema-caption" style={{ marginBottom: 10 }}>
            {version.changeSummary}
          </p>
          <table className="schema-field-table">
            <thead>
              <tr>
                <th>Field</th>
                <th>Type</th>
                <th>Required</th>
                <th>Description</th>
              </tr>
            </thead>
            <tbody>
              {version.fields.map((f) => (
                <tr key={f.name}>
                  <td>
                    <code className="schema-monospace">{f.name}</code>
                  </td>
                  <td>{f.type}</td>
                  <td>{f.required ? "Yes" : "No"}</td>
                  <td>{f.description}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <div className="schema-detail-grid">
            <div className="schema-detail-item">
              <dt>Checksum</dt>
              <dd className="schema-monospace">{version.checksum}</dd>
            </div>
            <div className="schema-detail-item">
              <dt>Created</dt>
              <dd>{version.createdAt}</dd>
            </div>
            <div className="schema-detail-item">
              <dt>Compatibility</dt>
              <dd>
                <CompatBadge compatibility={version.compatibility} />
              </dd>
            </div>
          </div>
          <div
            className="schema-label"
            style={{ marginBottom: 6, marginTop: 4 }}
          >
            Sample JSON
          </div>
          <pre className="schema-json-block" tabIndex={0} aria-label={`Sample JSON for ${version.name} v${version.version}`}>
            {version.sampleJson}
          </pre>
          <div className="schema-actions-row">
            <Button size="sm" onClick={handleCopy}>
              <Copy size={13} />
              Copy JSON
            </Button>
            <Button
              size="sm"
              onClick={() =>
                downloadText(
                  `${version.name.replace(/\s+/g, "_")}_v${version.version}.sample.json`,
                  version.sampleJson
                )
              }
            >
              <Download size={13} />
              Download
            </Button>
          </div>
        </div>
      )}
    </div>
  );
}

function ProposeSchemaModal({ onClose }: { onClose: () => void }) {
  const { createProposal } = useFlow();
  const [name, setName] = useState("");
  const [domain, setDomain] = useState("CRM");
  const [summary, setSummary] = useState("");
  const [risk, setRisk] = useState<"Standard" | "Medium" | "High">("Standard");
  const [error, setError] = useState("");

  const submit = (event: FormEvent) => {
    event.preventDefault();
    setError("");
    if (!name.trim()) {
      setError("Schema name is required.");
      return;
    }
    if (!domain.trim()) {
      setError("Domain is required.");
      return;
    }
    if (!summary.trim()) {
      setError("Summary is required.");
      return;
    }
    createProposal({
      title: `Propose schema: ${name.trim()}`,
      capability: "schema.registry.propose",
      risk,
      summary: `Domain: ${domain.trim()}. ${summary.trim()}`,
    });
    onClose();
  };

  return (
    <Modal
      title="Propose schema"
      description="Submit a schema proposal for review. The registry is never modified directly."
      onClose={onClose}
      footer={
        <>
          <Button onClick={onClose}>Cancel</Button>
          <Button variant="primary" type="submit" form="propose-schema-form">
            <ShieldCheck size={14} />
            Create proposal
          </Button>
        </>
      }
    >
      <form id="propose-schema-form" className="form-stack" onSubmit={submit}>
        {error && (
          <Notice tone="denied" title="Validation error">
            {error}
          </Notice>
        )}
        <Field label="Schema name">
          <input
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder="e.g. Invoice Line Item"
            required
          />
        </Field>
        <div className="form-two">
          <Field label="Domain">
            <select
              value={domain}
              onChange={(e) => setDomain(e.target.value)}
            >
              <option>CRM</option>
              <option>Revenue</option>
              <option>Platform</option>
              <option>Finance</option>
              <option>Compliance</option>
            </select>
          </Field>
          <Field label="Risk tier">
            <select
              value={risk}
              onChange={(e) =>
                setRisk(e.target.value as "Standard" | "Medium" | "High")
              }
            >
              <option>Standard</option>
              <option>Medium</option>
              <option>High</option>
            </select>
          </Field>
        </div>
        <Field label="Summary">
          <textarea
            rows={3}
            value={summary}
            onChange={(e) => setSummary(e.target.value)}
            placeholder="Describe the schema purpose, key fields, and intended consumers…"
            required
          />
        </Field>
        <Notice tone="info">
          This creates a frozen proposal for human review. No schema is added to
          the canonical registry until approved.
        </Notice>
      </form>
    </Modal>
  );
}

export function SchemaRegistryPage() {
  const [query, setQuery] = useState("");
  const [domain, setDomain] = useState("All domains");
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const [proposeOpen, setProposeOpen] = useState(false);

  const listQuery = trpc.platform.schemaRegistry.list.useQuery({
    query: query || undefined,
    domain: domain === "All domains" ? undefined : domain,
  });

  const versionsQuery = trpc.platform.schemaRegistry.versions.useQuery(
    { schemaId: expandedId ?? "" },
    { enabled: Boolean(expandedId) }
  );

  const schemas = listQuery.data ?? [];

  const toggleRow = (id: string) => {
    setExpandedId((current) => (current === id ? null : id));
  };

  const rows = schemas.map((s) => [
    <span className="primary-cell" key={`name-${s.schemaId}`}>
      <strong>{s.name}</strong>
      <code>{s.schemaId}</code>
    </span>,
    <span
      className="enterprise-badge enterprise-badge-domain"
      key={`domain-${s.schemaId}`}
    >
      {s.domain}
    </span>,
    s.owner,
    <code className="schema-monospace" key={`latest-${s.schemaId}`}>
      v{s.latestVersion}
    </code>,
    <span key={`count-${s.schemaId}`}>{s.versionCount} versions</span>,
    <Evidence state="sample" key={`evidence-${s.schemaId}`} />,
    <button
      key={`toggle-${s.schemaId}`}
      className={`schema-row-toggle ${expandedId === s.schemaId ? "expanded" : ""}`}
      onClick={() => toggleRow(s.schemaId)}
      aria-expanded={expandedId === s.schemaId}
      aria-label={`${expandedId === s.schemaId ? "Collapse" : "Expand"} versions for ${s.name}`}
    >
      <Plus size={14} />
    </button>,
  ]);

  return (
    <div className="flow-page schema-page">
      <SchemaStyles />
      <PageHeader
        eyebrow="Develop & Consume"
        title="Schema Registry"
        description="Business schema definitions with version history, field-level detail, and compatibility metadata. All entries are sample registry data."
        actions={
          <Button variant="primary" onClick={() => setProposeOpen(true)}>
            <Plus size={15} />
            Propose schema
          </Button>
        }
      />

      <Notice tone="info" title="Sample registry">
        This registry contains sample schema definitions for review and
        integration testing. No live health checks are performed.
      </Notice>

      <div className="schema-toolbar">
        <SearchField
          value={query}
          onChange={setQuery}
          placeholder="Search schemas by name or description"
        />
        <select
          value={domain}
          onChange={(e) => setDomain(e.target.value)}
          aria-label="Filter by domain"
        >
          {DOMAINS.map((d) => (
            <option key={d}>{d}</option>
          ))}
        </select>
      </div>

      {listQuery.isLoading && (
        <div className="schema-loading" role="status">
          <span>Loading schema registry…</span>
        </div>
      )}

      {listQuery.isError && (
        <div className="schema-error" role="alert">
          <AlertCircle size={16} />
          <span>Failed to load schemas. {listQuery.error.message}</span>
        </div>
      )}

      {!listQuery.isLoading && !listQuery.isError && schemas.length === 0 && (
        <div className="schema-empty">
          <FileJson size={28} style={{ marginBottom: 8, color: "var(--muted)" }} />
          <p>No schemas match the current filters.</p>
          <Button
            variant="ghost"
            onClick={() => {
              setQuery("");
              setDomain("All domains");
            }}
          >
            Clear filters
          </Button>
        </div>
      )}

      {!listQuery.isLoading && !listQuery.isError && schemas.length > 0 && (
        <Panel
          title="Business schemas"
          meta={`${schemas.length} schema${schemas.length === 1 ? "" : "s"} · sample registry`}
        >
          <div className="schema-table-wrap">
            <DataTable
              headers={[
                "Schema",
                "Domain",
                "Owner",
                "Latest",
                "Versions",
                "Evidence",
                "",
              ]}
              rows={rows}
            />
          </div>

          {expandedId && (
            <div className="schema-version-timeline">
              {versionsQuery.isLoading && (
                <div className="schema-loading" role="status">
                  <span>Loading versions…</span>
                </div>
              )}
              {versionsQuery.isError && (
                <div className="schema-error" role="alert">
                  <AlertCircle size={14} />
                  <span>
                    Failed to load versions. {versionsQuery.error.message}
                  </span>
                </div>
              )}
              {versionsQuery.data?.length === 0 && (
                <div className="schema-empty">No versions found.</div>
              )}
              {versionsQuery.data?.map((v) => (
                <SchemaVersionCard key={v.version} version={v} />
              ))}
            </div>
          )}
        </Panel>
      )}

      {proposeOpen && <ProposeSchemaModal onClose={() => setProposeOpen(false)} />}
    </div>
  );
}
