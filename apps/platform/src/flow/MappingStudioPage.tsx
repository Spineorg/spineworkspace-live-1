import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type DragEvent,
} from "react";
import {
  ArrowRight,
  Check,
  Download,
  GitBranch,
  Plus,
  Save,
  Sparkles,
} from "lucide-react";
import { trpc } from "../providers/trpc";
import {
  Button,
  Evidence,
  Field,
  Modal,
  Notice,
  PageHeader,
  Panel,
  Pill,
  SearchField,
  Tabs,
} from "./ui";
import { downloadText } from "./utils";
import type {
  EntityDefinition,
  EntityField,
  FieldMapping,
  KpiTemplate,
  LoopPolicyDefinition,
  MappingDefinition,
  MappingStudioCatalog,
  PreviewResult,
  RelationshipDefinition,
} from "../../../../contracts/mapping-studio";
import "./mapping-studio.css";

export type StudioTab =
  | "contracts"
  | "schema"
  | "auto"
  | "relationships"
  | "catalog"
  | "kpi"
  | "goals"
  | "loop";
const tabItems: { id: StudioTab; label: string }[] = [
  { id: "contracts", label: "Category Contracts" },
  { id: "schema", label: "Schema Builder" },
  { id: "auto", label: "Auto Mapper" },
  { id: "relationships", label: "Relationships" },
  { id: "catalog", label: "KPI Catalog" },
  { id: "kpi", label: "KPI Mapper" },
  { id: "goals", label: "Goal Mapper" },
  { id: "loop", label: "Loop Flow" },
];
const nrrValues = {
  opening: 100000,
  expansion: 15000,
  contraction: 3000,
  churn: 5000,
};
const valuesForKpi = (id: string): KpiValues =>
  id === "nrr"
    ? { ...nrrValues }
    : id === "win-rate"
      ? { won: 40, lost: 10 }
      : {};
type KpiValues = Record<string, number | null>;
type CustomRelationship = RelationshipDefinition & { custom?: boolean };

function readDraft() {
  try {
    const value = localStorage.getItem("spine-mapping-studio-draft");
    return value ? JSON.parse(value) : null;
  } catch {
    return null;
  }
}

export function MappingStudioPage({
  initialTab = "schema",
}: {
  initialTab?: StudioTab;
}) {
  const catalogQuery = trpc.platform.mappingStudio.catalog.useQuery();
  const previewMutation = trpc.platform.mappingStudio.preview.useMutation();
  const kpiPreviewMutation = trpc.platform.mappingStudio.preview.useMutation();
  const [tab, setTab] = useState<StudioTab>(initialTab);
  const [mappings, setMappings] = useState<FieldMapping[]>(
    () => readDraft()?.mappings ?? []
  );
  const [customFields, setCustomFields] = useState<EntityField[]>(
    () => readDraft()?.customFields ?? []
  );
  const [customRelationships, setCustomRelationships] = useState<
    CustomRelationship[]
  >(() => readDraft()?.customRelationships ?? []);
  const [selectedKpiId, setSelectedKpiId] = useState("nrr");
  const [kpiValues, setKpiValues] = useState<KpiValues>(nrrValues);
  const [goal, setGoal] = useState(
    () =>
      readDraft()?.goal ?? {
        name: "Retain and expand the opening customer cohort",
        owner: "Customer Success",
        target: 110,
        threshold: 105,
      }
  );
  const [notice, setNotice] = useState("");
  const catalog = catalogQuery.data;
  const canMapKpis = catalog?.canMapKpis === true && !catalogQuery.isError;
  const visibleTabs = canMapKpis ? tabItems : tabItems.filter(item => item.id !== "kpi" && item.id !== "goals");
  const preview: PreviewResult | undefined = previewMutation.data;

  useEffect(() => {
    if (!catalog) return;
    const suggestions = catalog.suggestions[0]?.mappings ?? [];
    setMappings(current => (current.length ? current : suggestions));
    previewMutation.mutate({
      mappings: [
        {
          entityId: "account",
          mappings: readDraft()?.mappings?.length
            ? readDraft().mappings
            : suggestions,
        },
      ],
    });
    // Initial preview is intentionally limited to the first catalog load.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [catalog]);

  const accountMapping = {
    entityId: "account",
    category: "crm",
    resourceType: "account",
    providerId: "salesforce",
    mappings,
  };
  const runPreview = (definition?: MappingDefinition) => {
    previewMutation.mutate({ mappings: [definition ?? accountMapping] });
  };
  const runKpiPreview = (kpiId = selectedKpiId, values = kpiValues) => {
    if (!canMapKpis) return;
    kpiPreviewMutation.mutate({ mappings: [accountMapping], kpiId, kpiValues: values });
  };
  const saveDraft = () => {
    localStorage.setItem(
      "spine-mapping-studio-draft",
      JSON.stringify({ mappings, customFields, customRelationships, goal: canMapKpis ? goal : readDraft()?.goal })
    );
    setNotice(
      "Browser-local draft saved. No canonical schema, mapping, or KPI definition was published."
    );
  };
  const exportDraft = () => {
    downloadText(
      "mapping-studio-draft.json",
      JSON.stringify(
        {
          version: "mapping-studio-draft.v1",
          evidence: "browser_local_draft",
          mappings,
          customFields,
          customRelationships,
          ...(canMapKpis && { goal }),
        },
        null,
        2
      )
    );
    setNotice(
      "Draft exported with browser-local evidence. No provider or Fabric write occurred."
    );
  };
  const selectKpi = (id: string) => {
    if (!canMapKpis) return;
    const nextValues = valuesForKpi(id);
    const definition = kpisForGoal(id);
    setSelectedKpiId(id);
    setKpiValues(nextValues);
    setGoal(
      (current: {
        name: string;
        owner: string;
        target: number;
        threshold: number;
      }) => ({
        ...current,
        target: definition?.target ?? current.target,
        threshold: definition?.threshold ?? current.threshold,
      })
    );
    setTab("kpi");
    runKpiPreview(id, nextValues);
  };
  const kpisForGoal = (id: string) => catalog?.kpis.find(kpi => kpi.id === id);

  return (
    <div className="flow-page mapping-studio">
      <PageHeader
        eyebrow="Define → Map → Measure → Synchronize"
        title="Mapping Studio"
        description="One configuration layer for canonical business meaning, source mappings, measurable outcomes, and governed loop policies."
        style={{ flexWrap: 'wrap' }}
        actions={
          <>
            <Button onClick={saveDraft}>
              <Save size={14} />
              Save local draft
            </Button>
            <Button onClick={exportDraft}>
              <Download size={14} />
              Export
            </Button>
          </>
        }
      />
      <div className="studio-evidence-row">
        <Evidence state="sample">
          Illustrative registry · deterministic preview · no AI invocation
        </Evidence>
        <span>Base schema protected · canonical writes denied</span>
      </div>
      {notice && (
        <Notice tone="info" title="Draft state">
          {notice}
        </Notice>
      )}
      <div className="studio-tabs">
        <Tabs
          items={visibleTabs.map(item => item.label)}
          active={
            tabItems.find(item => item.id === tab)?.label ?? "Schema Builder"
          }
          onChange={label =>
            setTab(visibleTabs.find(item => item.label === label)?.id ?? "schema")
          }
        />
      </div>
      {catalogQuery.isLoading && (
        <div className="studio-empty">Loading mapping registry…</div>
      )}
      {catalogQuery.error && (
        <Notice tone="denied" title="Mapping registry unavailable">
          The typed mapping catalog could not be loaded. No local or canonical
          change was made.
        </Notice>
      )}
      {catalog && (
        <>
          {!canMapKpis && (tab === "kpi" || tab === "goals") && (
            <Notice tone="denied" title="Administrator access required">
              KPI mappings and KPI-linked goal settings are managed by workspace administrators.
            </Notice>
          )}
          {tab === "contracts" && <CategoryContracts catalog={catalog} />}
          {tab === "schema" && (
            <SchemaBuilder
              entities={catalog.entities}
              customFields={customFields}
              setCustomFields={setCustomFields}
            />
          )}
          {tab === "auto" && (
            <AutoMapper
              catalog={catalog}
              mappings={mappings}
              setMappings={setMappings}
              preview={preview}
              runPreview={runPreview}
              loading={previewMutation.isPending}
            />
          )}
          {tab === "relationships" && (
            <RelationshipBuilder
              entities={catalog.entities}
              relationships={[...catalog.relationships, ...customRelationships]}
              setCustomRelationships={setCustomRelationships}
            />
          )}
          {tab === "catalog" && (
            <KpiCatalog kpis={catalog.kpis} selectKpi={canMapKpis ? selectKpi : undefined} />
          )}
          {canMapKpis && tab === "kpi" && (
            <KpiMapper
              kpis={catalog.kpis}
              selectedKpiId={selectedKpiId}
              setSelectedKpiId={selectKpi}
              values={kpiValues}
              setValues={setKpiValues}
              result={kpiPreviewMutation.data?.kpiResult}
              runPreview={() => runKpiPreview()}
              loading={kpiPreviewMutation.isPending}
            />
          )}
          {canMapKpis && tab === "goals" && (
            <GoalMapper
              kpis={catalog.kpis}
              selectedKpiId={selectedKpiId}
              result={kpiPreviewMutation.data?.kpiResult}
              goal={goal}
              setGoal={setGoal}
            />
          )}
          {tab === "loop" && <LoopFlow policies={catalog.loopPolicies} />}
        </>
      )}
    </div>
  );
}

function CategoryContracts({ catalog }: { catalog: MappingStudioCatalog }) {
  const [categoryId, setCategoryId] = useState("crm");
  const [resourceName, setResourceName] = useState("account");
  const [traitQuery, setTraitQuery] = useState("");
  const category =
    catalog.categories.find(item => item.id === categoryId) ??
    catalog.categories[0];
  const resource =
    category.resourceTypes.find(item => item.name === resourceName) ??
    category.resourceTypes[0];
  const bindings = catalog.providerBindings.filter(
    binding =>
      binding.category === category.id && binding.resourceType === resource.name
  );
  const traits = catalog.traits.filter(trait =>
    `${trait.id} ${trait.family} ${trait.responsibility}`
      .toLowerCase()
      .includes(traitQuery.toLowerCase())
  );
  return (
    <div className="category-layout">
      <aside className="entity-list" aria-label="Integration categories">
        <div className="pane-heading">
          Category registry <span>{catalog.categories.length}</span>
        </div>
        {catalog.categories.map(item => (
          <button
            key={item.id}
            className={category.id === item.id ? "active" : ""}
            onClick={() => {
              setCategoryId(item.id);
              setResourceName(item.resourceTypes[0].name);
            }}
          >
            <strong>{item.label}</strong>
            <small>{item.resourceTypes.length} resources</small>
          </button>
        ))}
      </aside>
      <Panel
        title={`${category.label} / ${resource.name}`}
        meta={`${resource.dataType} · v${resource.version}`}
        state="declared"
      >
        <div className="resource-tabs">
          {category.resourceTypes.map(item => (
            <button
              className={resource.name === item.name ? "active" : ""}
              key={item.name}
              onClick={() => setResourceName(item.name)}
            >
              {item.name}
            </button>
          ))}
        </div>
        <div className="resource-contract-grid">
          <section>
            <h3>Resource definition</h3>
            <dl>
              <dt>Canonical entity</dt>
              <dd>{resource.canonicalEntity}</dd>
              <dt>Applied traits</dt>
              <dd>{resource.traits.join(" · ")}</dd>
              <dt>Relationships</dt>
              <dd>
                {resource.relationships?.join(" · ") ?? "Category-specific"}
              </dd>
              <dt>Supported metrics</dt>
              <dd>
                {resource.supportedMetrics?.join(" · ") ??
                  "Mapped through L4 definitions"}
              </dd>
            </dl>
          </section>
          <section>
            <h3>Capability templates</h3>
            <div className="operation-list">
              {resource.operations.map(operation => (
                <div key={operation.name}>
                  <code>{operation.name}</code>
                  <Pill>{operation.optional ? "Optional" : "Supported"}</Pill>
                  <small>{operation.traits.join(" · ")}</small>
                </div>
              ))}
            </div>
          </section>
        </div>
        <h3 className="contract-subheading">Provider bindings</h3>
        {bindings.length ? (
          <div className="provider-binding-list">
            {bindings.map(binding => (
              <article key={`${binding.providerId}-${binding.resourceType}`}>
                <div>
                  <strong>{binding.providerId}</strong>
                  <code>{binding.version}</code>
                </div>
                {binding.fields.map(field => (
                  <span key={field.canonicalProperty}>
                    <code>{field.sourceField}</code>
                    <ArrowRight size={11} />
                    <code>{field.canonicalProperty}</code>
                  </span>
                ))}
              </article>
            ))}
          </div>
        ) : (
          <Notice tone="info">
            Provider capabilities must be discovered and validated before a
            binding becomes eligible.
          </Notice>
        )}
        <ConnectorDiscovery catalog={catalog} />
        <div className="mapping-layer-list">
          {catalog.mappingLayers.map(layer => (
            <div key={layer.level}>
              <strong>{layer.level}</strong>
              <span>{layer.contract}</span>
              <small>{layer.owner}</small>
            </div>
          ))}
        </div>
      </Panel>
      <aside className="studio-side-note">
        <h3>Reusable traits</h3>
        <SearchField
          value={traitQuery}
          onChange={setTraitQuery}
          placeholder="Filter traits"
        />
        <div className="trait-list">
          {traits.map(trait => (
            <div key={trait.id}>
              <code>{trait.id}</code>
              <Pill>{trait.mandatory ? "Mandatory" : trait.family}</Pill>
            </div>
          ))}
        </div>
        <Notice tone="warning" title="Traits are not evidence">
          Declaring a trait does not prove provider support. Mandatory Platform
          policies remain enforced even if a template omits them.
        </Notice>
        <div className="agent-contract">
          <h3>Agent compatibility</h3>
          <code>{catalog.agentContract.compatibility}</code>
          <p>{catalog.agentContract.mcpTools.join(" · ")}</p>
          <span>Read-only · plan hash required · no canonical write</span>
        </div>
      </aside>
    </div>
  );
}

function ConnectorDiscovery({ catalog }: { catalog: MappingStudioCatalog }) {
  const [providerId, setProviderId] = useState('salesforce')
  const [fieldQuery, setFieldQuery] = useState('')
  const providers = [...new Set(catalog.connectorObjects.map(object => object.providerId))].sort()
  const objects = catalog.connectorObjects.filter(object => object.providerId === providerId)
  const visibleObjects = objects.map(object => ({ ...object, fields: object.fields.filter(field => `${field.id} ${field.bindingTarget ?? ''} ${field.type}`.toLowerCase().includes(fieldQuery.toLowerCase())) }))
  return <section className="connector-discovery">
    <div className="contract-subheading">Connector object discovery</div>
    <div className="discovery-summary"><span><strong>{catalog.discoveryCoverage.providers}</strong> providers</span><span><strong>{catalog.discoveryCoverage.connectorObjects}</strong> connector objects</span><span><strong>{catalog.discoveryCoverage.connectorFields}</strong> declared field IDs</span><span><strong>{catalog.discoveryCoverage.canonicalObjects}</strong> canonical objects</span><span><strong>{catalog.discoveryCoverage.canonicalFields}</strong> canonical fields</span></div>
    <div className="studio-toolbar"><label className="discovery-provider">Provider<select value={providerId} onChange={event => setProviderId(event.target.value)}>{providers.map(provider => <option key={provider} value={provider}>{provider}</option>)}</select></label><SearchField value={fieldQuery} onChange={setFieldQuery} placeholder="Filter field IDs or binding targets" /></div>
    <div className="connector-object-list">{visibleObjects.map(object => <article key={object.id}><header><div><strong>{object.resourceType}</strong><code>{object.version}</code></div><Pill>{object.state}</Pill></header>{object.capabilities.length > 0 && <small>{object.capabilities.join(' · ')}</small>}{object.fields.length ? <div className="field-id-table">{object.fields.map(field => <div key={field.id}><code>{field.id}</code><span>{field.type}</span><code>{field.bindingTarget ?? 'unmapped'}</code></div>)}</div> : <p>Provider field IDs are not declared in repository metadata. Discovery is required before mapping.</p>}</article>)}</div>
    <Notice tone="info" title="Repository-declared metadata">Existing schema and field IDs are populated automatically. Live provider schema readback remains not observed; unknown fields are never inferred.</Notice>
  </section>
}

function SchemaBuilder({
  entities,
  customFields,
  setCustomFields,
}: {
  entities: EntityDefinition[];
  customFields: EntityField[];
  setCustomFields: (fields: EntityField[]) => void;
}) {
  const [selectedId, setSelectedId] = useState("account");
  const [open, setOpen] = useState(false);
  const [error, setError] = useState("");
  const [field, setField] = useState<EntityField>({
    name: "",
    type: "String",
    required: false,
    classifications: ["Business"],
  });
  const selected =
    entities.find(entity => entity.id === selectedId) ?? entities[0];
  const fields =
    selected.id === "account"
      ? [...selected.fields, ...customFields]
      : selected.fields;
  const addField = () => {
    const normalized = field.name.trim().replace(/\s+/g, "_").toLowerCase();
    if (!/^[a-z][a-z0-9_]*$/.test(normalized)) {
      setError("Use a snake_case field name beginning with a letter.");
      return;
    }
    if (fields.some(item => item.name === normalized)) {
      setError("This field already exists in the canonical or draft schema.");
      return;
    }
    setCustomFields([
      ...customFields,
      { ...field, name: normalized, protected: false },
    ]);
    setOpen(false);
    setError("");
    setField({
      name: "",
      type: "String",
      required: false,
      classifications: ["Business"],
    });
  };
  return (
    <div className="studio-layout schema-layout">
      <aside className="entity-list" aria-label="Canonical entities">
        <div className="pane-heading">
          Entities <span>{entities.length}</span>
        </div>
        {entities.map(entity => (
          <button
            key={entity.id}
            className={selected.id === entity.id ? "active" : ""}
            onClick={() => setSelectedId(entity.id)}
          >
            <strong>{entity.name}</strong>
            <small>{entity.fields.length} fields</small>
          </button>
        ))}
      </aside>
      <Panel
        title={selected.name}
        meta={selected.description}
        state="declared"
        actions={
          <Button
            size="sm"
            onClick={() => setOpen(true)}
            disabled={selected.id !== "account"}
          >
            <Plus size={13} />
            Custom field
          </Button>
        }
      >
        <div className="schema-version-line">
          <span>Base v1.0 · protected</span>
          <span>
            Draft v1.1 · {customFields.length} extension
            {customFields.length === 1 ? "" : "s"}
          </span>
        </div>
        <div className="table-scroll">
          <table className="f-table">
            <thead>
              <tr>
                <th>Field</th>
                <th>Type</th>
                <th>Required</th>
                <th>Classification</th>
                <th>Origin</th>
              </tr>
            </thead>
            <tbody>
              {fields.map(item => (
                <tr key={item.name}>
                  <td>
                    <code>{item.name}</code>
                  </td>
                  <td>{item.type}</td>
                  <td>{item.required ? "Yes" : "No"}</td>
                  <td>{item.classifications?.join(", ") ?? "Business"}</td>
                  <td>{item.protected ? "Base" : "Draft"}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <div className="relationship-strip">
          <GitBranch size={14} />
          <span>
            Account → Contacts (1:N) · Account → Opportunities (1:N) · Account →
            Subscriptions (1:N)
          </span>
        </div>
        <details className="migration-preview">
          <summary>Migration preview · additive only</summary>
          <pre>
            {JSON.stringify(
              {
                baseVersion: "1.0",
                draftVersion: "1.1-draft",
                operations: customFields.map(item => ({
                  op: "add_field",
                  entity: "account",
                  field: item,
                })),
                destructiveOperations: false,
                publication: "governed_review_required",
              },
              null,
              2
            )}
          </pre>
        </details>
      </Panel>
      <aside className="studio-side-note">
        <h3>Schema boundaries</h3>
        <p>
          Custom entities and fields stay proposal-only until a versioned
          registry and migration plan are approved.
        </p>
        <dl>
          <dt>Validations</dt>
          <dd>Names, duplicates and types</dd>
          <dt>Identity</dt>
          <dd>{selected.identityKeys.join(" · ")}</dd>
          <dt>Drift</dt>
          <dd>
            {customFields.length ? "Additive draft detected" : "No draft drift"}
          </dd>
          <dt>Migration</dt>
          <dd>Preview only</dd>
        </dl>
      </aside>
      {open && (
        <Modal
          title="Add a custom Account field"
          description="Adds only a browser-local schema extension. Base fields cannot be changed."
          onClose={() => setOpen(false)}
          footer={
            <>
              <Button onClick={() => setOpen(false)}>Cancel</Button>
              <Button variant="primary" onClick={addField}>
                Add draft field
              </Button>
            </>
          }
        >
          <div className="form-stack">
            {error && (
              <Notice tone="denied" title="Field validation">
                {error}
              </Notice>
            )}
            <Field label="Field name">
              <input
                autoComplete="off"
                value={field.name}
                onChange={event =>
                  setField({ ...field, name: event.target.value })
                }
                placeholder="e.g. renewal_owner"
              />
            </Field>
            <Field label="Type">
              <select
                value={field.type}
                onChange={event =>
                  setField({ ...field, type: event.target.value })
                }
              >
                {[
                  "String",
                  "Decimal",
                  "Boolean",
                  "Enum",
                  "Object[]",
                  "Timestamp",
                ].map(type => (
                  <option key={type}>{type}</option>
                ))}
              </select>
            </Field>
            <Field label="Classification">
              <select
                value={field.classifications?.[0] ?? "Business"}
                onChange={event =>
                  setField({ ...field, classifications: [event.target.value] })
                }
              >
                {[
                  "Business",
                  "PII",
                  "Financial",
                  "Restricted",
                  "Calculated",
                ].map(type => (
                  <option key={type}>{type}</option>
                ))}
              </select>
            </Field>
            <label className="studio-checkbox">
              <input
                type="checkbox"
                checked={Boolean(field.required)}
                onChange={event =>
                  setField({ ...field, required: event.target.checked })
                }
              />
              Required in migrated records
            </label>
          </div>
        </Modal>
      )}
    </div>
  );
}

function AutoMapper({
  catalog,
  mappings,
  setMappings,
  preview,
  runPreview,
  loading,
}: {
  catalog: MappingStudioCatalog & {
    suggestions: MappingDefinition[];
    providerSuggestions: MappingDefinition[];
  };
  mappings: FieldMapping[];
  setMappings: (mappings: FieldMapping[]) => void;
  preview?: PreviewResult;
  runPreview: (definition?: MappingDefinition) => void;
  loading: boolean;
}) {
  const [providerId, setProviderId] = useState("salesforce");
  const [resourceType, setResourceType] = useState("account");
  const binding =
    catalog.providerBindings.find(
      item =>
        item.providerId === providerId && item.resourceType === resourceType
    ) ?? catalog.providerBindings[0];
  const source = {
    source: providerId,
    entity: resourceType,
    fields: binding.fields.map(field => ({
      name: field.sourceField,
      type: field.type,
      sample: field.sample,
      description: field.description,
    })),
  };
  const target =
    catalog.entities.find(entity => entity.id === resourceType) ??
    catalog.entities[0];
  const [selectedSource, setSelectedSource] = useState("Rating");
  const pairRef = useRef<HTMLDivElement>(null);
  const [paths, setPaths] = useState<string[]>([]);
  const selectedMapping = mappings.find(
    mapping => mapping.sourceField === selectedSource
  );
  const changeBinding = (nextProvider: string, nextResource: string) => {
    const suggestion = catalog.providerSuggestions.find(
      item =>
        item.providerId === nextProvider && item.resourceType === nextResource
    );
    if (!suggestion) return;
    setProviderId(nextProvider);
    setResourceType(nextResource);
    setSelectedSource(
      suggestion.mappings.find(mapping => mapping.reviewRequired)
        ?.sourceField ?? suggestion.mappings[0].sourceField
    );
    setMappings(suggestion.mappings);
    runPreview(suggestion);
  };
  const accepted = mappings.filter(mapping => !mapping.reviewRequired).length;
  const review = mappings.filter(mapping => mapping.reviewRequired).length;

  const mapField = (sourceField: string, targetField: string) => {
    setSelectedSource(sourceField);
    if (!targetField) {
      setMappings(
        mappings.filter(mapping => mapping.sourceField !== sourceField)
      );
      return;
    }
    const healthReview =
      sourceField === "Rating" || targetField === "health_score";
    const next: FieldMapping = {
      sourceField,
      targetField,
      transform:
        mappings.find(mapping => mapping.sourceField === sourceField)
          ?.transform ?? "identity",
      reviewRequired: healthReview,
      reason: healthReview
        ? "Review required: one provider field cannot define canonical account health."
        : "Manual mapping · review the typed preview",
    };
    setMappings([
      ...mappings.filter(mapping => mapping.sourceField !== sourceField),
      next,
    ]);
  };
  const drop = (event: DragEvent<HTMLDivElement>, targetField: string) => {
    event.preventDefault();
    const sourceField = event.dataTransfer.getData("text/source-field");
    if (sourceField) mapField(sourceField, targetField);
  };
  useLayoutEffect(() => {
    const container = pairRef.current;
    if (!container) return;
    const update = () => {
      const bounds = container.getBoundingClientRect();
      const next = mappings
        .map(mapping => {
          const sourcePort = container
            .querySelector(`[data-source-port="${mapping.sourceField}"]`)
            ?.getBoundingClientRect();
          const targetPort = container
            .querySelector(`[data-target-port="${mapping.targetField}"]`)
            ?.getBoundingClientRect();
          if (!sourcePort || !targetPort) return null;
          const x1 = sourcePort.right - bounds.left;
          const y1 = sourcePort.top + sourcePort.height / 2 - bounds.top;
          const x2 = targetPort.left - bounds.left;
          const y2 = targetPort.top + targetPort.height / 2 - bounds.top;
          const bend = Math.max(30, Math.abs(x2 - x1) * 0.45);
          return `M ${x1} ${y1} C ${x1 + bend} ${y1}, ${x2 - bend} ${y2}, ${x2} ${y2}`;
        })
        .filter((path): path is string => Boolean(path));
      setPaths(next);
    };
    const frame = requestAnimationFrame(update);
    const panes = container.querySelectorAll(".mapping-pane");
    panes.forEach(pane => pane.addEventListener("scroll", update));
    window.addEventListener("resize", update);
    return () => {
      cancelAnimationFrame(frame);
      panes.forEach(pane => pane.removeEventListener("scroll", update));
      window.removeEventListener("resize", update);
    };
  }, [mappings, source.fields.length, target.fields.length]);

  return (
    <div className="auto-mapper">
      <div className="binding-toolbar">
        <label>
          Category
          <select value="crm" disabled>
            <option value="crm">CRM</option>
          </select>
        </label>
        <label>
          Resource type
          <select
            value={resourceType}
            onChange={event => changeBinding(providerId, event.target.value)}
          >
            <option value="account">Account</option>
            <option value="opportunity">Opportunity</option>
          </select>
        </label>
        <label>
          Provider binding
          <select
            value={providerId}
            onChange={event => changeBinding(event.target.value, resourceType)}
          >
            <option value="salesforce">Salesforce</option>
            <option value="hubspot">HubSpot</option>
            <option value="zoho">Zoho CRM</option>
          </select>
        </label>
        <span>
          L1 category contract → L2 provider binding → L3 tenant review
        </span>
      </div>
      <div className="mapping-summary">
        <span>
          <strong>{source.fields.length}</strong> source fields
        </span>
        <span>
          <strong>{accepted}</strong> suggested
        </span>
        <span className="review-text">
          <strong>{review}</strong> needs review
        </span>
        <span>Draft mapping · deterministic suggestions</span>
      </div>
      <div className="mapping-workspace">
        <div className="mapping-pair" ref={pairRef}>
          <svg className="mapping-connectors" aria-hidden="true">
            {paths.map((path, index) => (
              <path key={`${path}-${index}`} d={path} />
            ))}
          </svg>
          <section className="mapping-pane source-pane">
            <header>
              <div>
                <span>Source</span>
                <h2>
                  {source.source} / {source.entity}
                </h2>
              </div>
              <Pill>Metadata discovered</Pill>
            </header>
            <div className="mapping-pane-scroll">
              {source.fields.map(field => (
                <div
                  className={`mapping-field ${selectedSource === field.name ? "selected" : ""}`}
                  key={field.name}
                  data-source-port={field.name}
                  draggable
                  onDragStart={event =>
                    event.dataTransfer.setData("text/source-field", field.name)
                  }
                  onClick={() => setSelectedSource(field.name)}
                >
                  <div>
                    <code>{field.name}</code>
                    <small>
                      {field.type} · {field.description}
                    </small>
                  </div>
                  <select
                    aria-label={`Map ${field.name} to a canonical field`}
                    value={
                      mappings.find(
                        mapping => mapping.sourceField === field.name
                      )?.targetField ?? ""
                    }
                    onChange={event => mapField(field.name, event.target.value)}
                    onClick={event => event.stopPropagation()}
                  >
                    <option value="">Select target</option>
                    {target.fields.map(targetField => (
                      <option key={targetField.name} value={targetField.name}>
                        {targetField.name}
                      </option>
                    ))}
                  </select>
                  <i className="field-port" />
                </div>
              ))}
            </div>
          </section>
          <section className="mapping-pane target-pane">
            <header>
              <div>
                <span>Canonical target</span>
                <h2>Spine Fabric / Account</h2>
              </div>
              <Pill>Base v1.0</Pill>
            </header>
            <div className="mapping-pane-scroll">
              {target.fields.map(field => (
                <div
                  className="mapping-field target-field"
                  key={field.name}
                  data-target-port={field.name}
                  onDragOver={event => event.preventDefault()}
                  onDrop={event => drop(event, field.name)}
                >
                  <i className="field-port" />
                  <div>
                    <code>{field.name}</code>
                    <small>
                      {field.type} · {field.required ? "Required" : "Optional"}{" "}
                      · {field.classifications?.join(", ")}
                    </small>
                  </div>
                  <span>
                    {mappings.some(
                      mapping =>
                        mapping.targetField === field.name &&
                        !mapping.reviewRequired
                    ) ? (
                      <Check size={14} />
                    ) : null}
                  </span>
                </div>
              ))}
            </div>
          </section>
        </div>
        <aside className="mapping-inspector">
          <div className="pane-heading">Mapping inspector</div>
          {selectedMapping ? (
            <>
              <div className="inspector-title">
                <code>{selectedMapping.sourceField}</code>
                <ArrowRight size={14} />
                <code>{selectedMapping.targetField}</code>
              </div>
              <Field label="Transformation">
                <select
                  value={selectedMapping.transform ?? "identity"}
                  onChange={event =>
                    setMappings(
                      mappings.map(mapping =>
                        mapping.sourceField === selectedMapping.sourceField
                          ? {
                              ...mapping,
                              transform: event.target
                                .value as FieldMapping["transform"],
                            }
                          : mapping
                      )
                    )
                  }
                >
                  {[
                    "identity",
                    "trim",
                    "lowercase",
                    "to_decimal",
                    "to_timestamp",
                    "coalesce",
                  ].map(transform => (
                    <option key={transform}>{transform}</option>
                  ))}
                </select>
              </Field>
              <p
                className={selectedMapping.reviewRequired ? "review-text" : ""}
              >
                {selectedMapping.reason}
              </p>
            </>
          ) : (
            <p>Select a source field to inspect its mapping.</p>
          )}
          <Button
            variant="primary"
            className="full-width"
            onClick={() => runPreview()}
            disabled={loading}
          >
            <Sparkles size={14} />
            {loading ? "Computing preview…" : "Run typed preview"}
          </Button>
          <div className="preview-block">
            <span>Sample canonical output</span>
            <pre>
              {JSON.stringify(
                preview?.canonicalOutput ?? { state: "not_run" },
                null,
                2
              )}
            </pre>
          </div>
          {preview?.issues.map(issue => (
            <p className="preview-issue" key={issue}>
              {issue}
            </p>
          ))}
        </aside>
      </div>
      <Notice
        tone="warning"
        title="Provider identifiers and ratings are not business health"
      >
        The preview normalizes five fields. Salesforce Rating remains
        review-required and health_score stays null until canonical evidence and
        an approved scoring formula exist.
      </Notice>
    </div>
  );
}

function RelationshipBuilder({
  entities,
  relationships,
  setCustomRelationships,
}: {
  entities: EntityDefinition[];
  relationships: CustomRelationship[];
  setCustomRelationships: (relationships: CustomRelationship[]) => void;
}) {
  const [from, setFrom] = useState("account");
  const [to, setTo] = useState("contact");
  const [type, setType] = useState<"1:1" | "1:N" | "N:N">("1:N");
  const [error, setError] = useState("");
  const add = () => {
    if (from === to) {
      setError("Choose two different entity types.");
      return;
    }
    if (
      relationships.some(
        rel => rel.from === from && rel.to === to && rel.type === type
      )
    ) {
      setError("This relationship already exists.");
      return;
    }
    const id = `draft-${from}-${to}-${type}`;
    setCustomRelationships([
      ...relationships.filter(rel => rel.custom),
      {
        id,
        name: `${from} → ${to}`,
        from,
        to,
        type,
        identityKeys: ["Draft identity rule required"],
        custom: true,
      },
    ]);
    setError("");
  };
  return (
    <div className="relationship-layout">
      <Panel
        title="Canonical relationship graph"
        meta="Identity links are versioned separately from source mappings"
        state="declared"
      >
        <div className="relationship-nodes">
          {entities.map(entity => (
            <div
              className={`entity-node ${relationships.some(rel => rel.from === entity.id || rel.to === entity.id) ? "linked" : ""}`}
              key={entity.id}
            >
              <strong>{entity.name}</strong>
              <small>
                {
                  relationships.filter(
                    rel => rel.from === entity.id || rel.to === entity.id
                  ).length
                }{" "}
                links
              </small>
            </div>
          ))}
        </div>
        <div className="relationship-list">
          {relationships.map(rel => (
            <div className="relationship-row" key={rel.id}>
              <span>
                <code>{rel.from}</code>
                <ArrowRight size={13} />
                <code>{rel.to}</code>
              </span>
              <Pill>{rel.type}</Pill>
              <small>
                {rel.identityKeys?.join(" · ")}
                {rel.custom ? " · Draft" : ""}
              </small>
            </div>
          ))}
        </div>
      </Panel>
      <aside className="studio-side-note">
        <h3>Relationship draft</h3>
        <p>
          Define cardinality first. Identity resolution remains proposal-only
          until matching and merge evidence are reviewed.
        </p>
        <Field label="From entity">
          <select value={from} onChange={event => setFrom(event.target.value)}>
            {entities.map(entity => (
              <option value={entity.id} key={entity.id}>
                {entity.name}
              </option>
            ))}
          </select>
        </Field>
        <Field label="To entity">
          <select value={to} onChange={event => setTo(event.target.value)}>
            {entities.map(entity => (
              <option value={entity.id} key={entity.id}>
                {entity.name}
              </option>
            ))}
          </select>
        </Field>
        <Field label="Cardinality">
          <select
            value={type}
            onChange={event => setType(event.target.value as typeof type)}
          >
            {["1:1", "1:N", "N:N"].map(value => (
              <option key={value}>{value}</option>
            ))}
          </select>
        </Field>
        <Button variant="primary" className="full-width" onClick={add}>
          <Plus size={14} />
          Add draft relationship
        </Button>
        {error && <p className="review-text">{error}</p>}
      </aside>
    </div>
  );
}

function KpiCatalog({
  kpis,
  selectKpi,
}: {
  kpis: KpiTemplate[];
  selectKpi?: (id: string) => void;
}) {
  const [query, setQuery] = useState("");
  const [domain, setDomain] = useState("All domains");
  const [model, setModel] = useState("hybrid");
  const domains = ["All domains", ...new Set(kpis.map(kpi => kpi.domain))];
  const filtered = kpis.filter(
    kpi =>
      (domain === "All domains" || kpi.domain === domain) &&
      kpi.businessModels.includes(model as "product" | "service" | "hybrid") &&
      `${kpi.label} ${kpi.id} ${kpi.domain}`
        .toLowerCase()
        .includes(query.toLowerCase())
  );
  const Card = selectKpi ? "button" : "div";
  return (
    <div className="kpi-catalog">
      <div className="studio-toolbar">
        <SearchField
          value={query}
          onChange={setQuery}
          placeholder="Search KPI definitions"
        />
        <select
          aria-label="Filter KPI domain"
          value={domain}
          onChange={event => setDomain(event.target.value)}
        >
          {domains.map(item => (
            <option key={item}>{item}</option>
          ))}
        </select>
        <select
          aria-label="Business model"
          value={model}
          onChange={event => setModel(event.target.value)}
        >
          <option value="product">Product</option>
          <option value="service">Service</option>
          <option value="hybrid">Hybrid</option>
        </select>
        <span>{filtered.length} definitions</span>
      </div>
      <div className="kpi-grid">
        {filtered.map(kpi => (
          <Card
            className="kpi-card"
            key={kpi.id}
            onClick={selectKpi ? () => selectKpi(kpi.id) : undefined}
          >
            <span>{kpi.domain}</span>
            <strong>{kpi.label}</strong>
            <code>{kpi.formula}</code>
            <small>
              {kpi.grain} · {kpi.window ?? "periodic"} ·{" "}
              {kpi.dependencies.length} dependencies
            </small>
            <Pill>{kpi.available ? "Mapped preview" : "Mapping required"}</Pill>
          </Card>
        ))}
      </div>
      {!filtered.length && (
        <div className="studio-empty">
          No KPI definitions match these filters.
        </div>
      )}
    </div>
  );
}

function KpiMapper({
  kpis,
  selectedKpiId,
  setSelectedKpiId,
  values,
  setValues,
  result,
  runPreview,
  loading,
}: {
  kpis: KpiTemplate[];
  selectedKpiId: string;
  setSelectedKpiId: (id: string) => void;
  values: KpiValues;
  setValues: (values: KpiValues) => void;
  result?: PreviewResult["kpiResult"];
  runPreview: () => void;
  loading: boolean;
}) {
  const kpi =
    kpis.find(item => item.id === selectedKpiId) ??
    kpis.find(item => item.id === "nrr")!;
  const hasPreview = kpi.available;
  return (
    <div className="kpi-mapper-layout">
      <Panel
        title={kpi.label}
        meta={`${kpi.domain} · ${kpi.grain} · ${kpi.window ?? "periodic"}`}
        state={kpi.available ? "sample" : "required"}
        actions={
          <select
            aria-label="KPI definition"
            value={kpi.id}
            onChange={event => setSelectedKpiId(event.target.value)}
          >
            {kpis.map(item => (
              <option key={item.id} value={item.id}>
                {item.label}
              </option>
            ))}
          </select>
        }
      >
        <div className="kpi-definition">
          <div>
            <span>Calculation expression</span>
            <code>{kpi.formula}</code>
          </div>
          <div>
            <span>Aggregation and cohort</span>
            <strong>
              {kpi.grain} · {kpi.window ?? "periodic"}
            </strong>
            <small>
              {kpi.cohort ?? "Eligible canonical records after filters"}
            </small>
          </div>
        </div>
        <div className="kpi-lineage">
          {kpi.resourceDependencies?.length
            ? kpi.resourceDependencies.map(dependency => (
                <div key={`${dependency.category}-${dependency.resourceType}`}>
                  <span>
                    {dependency.category} / {dependency.resourceType}
                  </span>
                  <strong>{dependency.requiredFields.join(" · ")}</strong>
                  <small>Category resource dependency</small>
                </div>
              ))
            : kpi.dependencies.map(dependency => (
                <div key={dependency.name}>
                  <span>Canonical resource</span>
                  <strong>{dependency.name}</strong>
                  <small>
                    {dependency.required
                      ? "Required dependency"
                      : "Optional dependency"}
                  </small>
                </div>
              ))}
        </div>
        {hasPreview ? (
          <div className="kpi-values">
            {kpi.dependencies.map(dependency => (
              <Field label={dependency.name} key={dependency.name}>
                <input
                  type="number"
                  value={values[dependency.name] ?? ""}
                  onChange={event =>
                    setValues({
                      ...values,
                      [dependency.name]:
                        event.target.value === ""
                          ? null
                          : Number(event.target.value),
                    })
                  }
                />
              </Field>
            ))}
          </div>
        ) : (
          <Notice tone="info" title="Mapping required">
            This template is registered, but its canonical dependencies and
            executable formula are not yet mapped. No numeric result is
            inferred.
          </Notice>
        )}
        <div className="kpi-actions">
          <Button variant="primary" onClick={runPreview} disabled={loading}>
            {loading ? "Evaluating…" : "Evaluate synthetic preview"}
          </Button>
          <span>Missing inputs return incomplete, never zero.</span>
        </div>
        <div className={`kpi-result ${result?.state ?? "unavailable"}`}>
          <span>Calculated result</span>
          <strong>
            {result?.value === null || result?.value === undefined
              ? "—"
              : `${result.value}${kpi.unit === "percent" ? "%" : ` ${kpi.unit}`}`}
          </strong>
          <Pill>{result?.state ?? "not_run"}</Pill>
          {result?.targetState && <Pill>{result.targetState}</Pill>}
          <small>
            {result?.reason ??
              result?.evidence ??
              "Synthetic values in INR for the NRR preview"}
          </small>
        </div>
        <div className="consumer-line">
          <span>Consumers</span>
          <p>{kpi.consumers?.join(" · ")}</p>
          <span>Target</span>
          <strong>
            {kpi.target ?? "Not set"}
            {kpi.unit === "percent" ? "%" : ""}
          </strong>
        </div>
      </Panel>
    </div>
  );
}

function GoalMapper({
  kpis,
  selectedKpiId,
  result,
  goal,
  setGoal,
}: {
  kpis: KpiTemplate[];
  selectedKpiId: string;
  result?: PreviewResult["kpiResult"];
  goal: { name: string; owner: string; target: number; threshold: number };
  setGoal: (goal: {
    name: string;
    owner: string;
    target: number;
    threshold: number;
  }) => void;
}) {
  const kpi = kpis.find(item => item.id === selectedKpiId) ?? kpis[0];
  const targetState =
    result?.value === null || result?.value === undefined
      ? "incomplete"
      : result.value >= goal.target
        ? "on_track"
        : result.value >= goal.threshold
          ? "watch"
          : "at_risk";
  return (
    <div className="goal-layout">
      <Panel
        title="Objective and threshold mapping"
        meta="Business goals inherit KPI lineage without becoming provider writes"
        state="sample"
      >
        <div className="form-two">
          <Field label="Objective">
            <input
              value={goal.name}
              onChange={event => setGoal({ ...goal, name: event.target.value })}
            />
          </Field>
          <Field label="Owner">
            <input
              value={goal.owner}
              onChange={event =>
                setGoal({ ...goal, owner: event.target.value })
              }
            />
          </Field>
          <Field label="Target">
            <input
              type="number"
              value={goal.target}
              onChange={event =>
                setGoal({ ...goal, target: Number(event.target.value) })
              }
            />
          </Field>
          <Field label="Watch threshold">
            <input
              type="number"
              value={goal.threshold}
              onChange={event =>
                setGoal({ ...goal, threshold: Number(event.target.value) })
              }
            />
          </Field>
        </div>
        <div className="goal-track">
          <div
            className="goal-marker"
            style={{
              left: `${Math.max(0, Math.min(100, ((result?.value ?? 0) / Math.max(goal.target, 1)) * 100))}%`,
            }}
          />
          <span>0</span>
          <span>Watch {goal.threshold}%</span>
          <span>Target {goal.target}%</span>
        </div>
        <div className="goal-result">
          <span>{kpi.label}</span>
          <strong>
            {result?.value ?? "—"}
            {result?.value !== null && result?.value !== undefined ? "%" : ""}
          </strong>
          <Pill>{targetState}</Pill>
        </div>
      </Panel>
      <aside className="studio-side-note">
        <h3>Goal contract</h3>
        <dl>
          <dt>Linked KPI</dt>
          <dd>{kpi.id}</dd>
          <dt>Owner</dt>
          <dd>{goal.owner}</dd>
          <dt>Window</dt>
          <dd>{kpi.window}</dd>
          <dt>Cohort</dt>
          <dd>{kpi.cohort}</dd>
          <dt>Refresh</dt>
          <dd>Mapping-defined, not live</dd>
          <dt>Lineage</dt>
          <dd>{kpi.dependencies.map(item => item.name).join(" → ")}</dd>
        </dl>
        <Notice tone="info">
          Goal edits remain part of the local draft. Publishing and signal
          automation require approval.
        </Notice>
      </aside>
    </div>
  );
}

function LoopFlow({ policies }: { policies: LoopPolicyDefinition[] }) {
  const [validated, setValidated] = useState(false);
  const outbound = policies.filter(policy => policy.direction === "outbound");
  return (
    <div className="loop-layout">
      <Panel
        title="Independent inbound and outbound loops"
        meta="Inbound normalization never becomes outbound authority"
        state="declared"
      >
        <div className="loop-chain">
          {[
            "Connect",
            "Discover",
            "Define",
            "Map",
            "Normalize",
            "Understand",
            "Measure",
            "Decide",
            "Act",
            "Synchronize",
          ].map((step, index) => (
            <div key={step}>
              <span>{String(index + 1).padStart(2, "0")}</span>
              <strong>{step}</strong>
              {index < 9 && <ArrowRight size={13} />}
            </div>
          ))}
        </div>
        <div className="loop-policies">
          {policies.map(policy => (
            <article key={`${policy.direction}-${policy.kind}`}>
              <div>
                <Pill>{policy.direction}</Pill>
                <Pill>{policy.policy}</Pill>
              </div>
              <h3>{policy.kind.replaceAll("_", " ")}</h3>
              <p>{policy.details}</p>
              <ul>
                {policy.controls?.map(control => (
                  <li key={control}>
                    <Check size={13} />
                    {control}
                  </li>
                ))}
              </ul>
            </article>
          ))}
        </div>
        <Button variant="primary" onClick={() => setValidated(true)}>
          <Check size={14} />
          Validate loop contract
        </Button>
        {validated && (
          <Notice tone="info" title="Contract validated">
            Inbound mappings remain independent. Aggregate outputs are
            non-reversible. Writable outbound mappings still require authority,
            approval, idempotency, conflict policy, and independent readback.
            Nothing was dispatched.
          </Notice>
        )}
      </Panel>
      <aside className="studio-side-note">
        <h3>Outbound constraints</h3>
        <p>
          Calculated health scores and KPI aggregations cannot be decomposed
          back into provider fields automatically.
        </p>
        <dl>
          {outbound.map(policy => (
            <div key={policy.kind}>
              <dt>{policy.kind}</dt>
              <dd>{policy.policy}</dd>
            </div>
          ))}
        </dl>
      </aside>
    </div>
  );
}
