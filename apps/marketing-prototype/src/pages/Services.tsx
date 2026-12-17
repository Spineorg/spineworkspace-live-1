import { ArrowDown, ArrowRight, ArrowUpRight, Check, LayoutDashboard, PanelsTopLeft } from 'lucide-react'
import { Link } from 'react-router'
import { PageHero, SectionTitle } from '../components/Marketing'
import { assessmentHref, assessmentInputs, kpiExamples, platformServices, serviceEngagement } from '../data/content'

const kpiContract = [
  ['Business question', 'The decision, unit, grain, scope, and operating threshold are explicit.'],
  ['Formula & exclusions', 'The calculation, inclusions, exclusions, and exception behavior are reviewable.'],
  ['Source lineage', 'Each measure can be traced to its contributing systems, fields, and operational objects.'],
  ['Freshness', 'The expected update cadence and empty, partial, or stale-data behavior are part of the contract.'],
  ['Ownership', 'Named business and technical owners remain accountable for definition and source changes.'],
  ['Reconciliation', 'A customer-approved sample, discrepancy log, and known gaps accompany activation.'],
]

export default function Services() {
  return (
    <>
      <PageHero
        label="PLATFORM SERVICES · INTEGRATION + OPERATIONAL INTELLIGENCE"
        title="Integrate what you use. Measure what matters."
        intro="We connect the applications you already run, engineer business-model- and role-aware KPIs with traceable source logic, and deliver the result in Spine Human Workbench or your own frontend. The Platform provides the integration, context, governance, and evidence underneath."
      >
        <div className="service-blueprint" aria-label="Existing applications connect through Spine Platform to Human Workbench or a customer-owned frontend">
          <div className="blueprint-sources">
            <span className="mono-label">YOUR EXISTING APPLICATIONS</span>
            <div>
              <span>CRM</span>
              <span>Support</span>
              <span>Finance</span>
              <span>Custom apps</span>
            </div>
          </div>
          <ArrowDown className="blueprint-arrow" aria-hidden="true" />
          <div className="blueprint-platform">
            <span className="mono-label">SPINE PLATFORM</span>
            <strong>Connected context. Explicit KPI contracts.</strong>
            <p>Sources · definitions · access · evidence</p>
          </div>
          <ArrowDown className="blueprint-arrow" aria-hidden="true" />
          <div className="blueprint-destinations">
            <div>
              <LayoutDashboard aria-hidden="true" />
              <strong>Human Workbench</strong>
              <span>A shared operational surface</span>
            </div>
            <div>
              <PanelsTopLeft aria-hidden="true" />
              <strong>Your frontend</strong>
              <span>The same governed contracts</span>
            </div>
          </div>
          <p className="blueprint-note">ILLUSTRATIVE DELIVERY PATTERN · NOT LIVE SYSTEM STATUS</p>
        </div>
      </PageHero>

      <section className="section section-light services-offerings">
        <div className="site-container">
          <SectionTitle
            title="A productized path from KPI gap to operating service."
            copy="Start with an assessment, activate only the agreed sources and KPIs, then render and operate the result. Each service has a defined customer fit, working outputs, and acceptance evidence; pricing is scoped separately."
          />
          <div className="service-offering-list">
            {platformServices.map((service) => (
              <article key={service.number}>
                <span className="mono-label">{service.number}</span>
                <div className="service-offering-copy">
                  <h3>{service.name}</h3>
                  <p className="service-summary">{service.summary}</p>
                  <p>{service.copy}</p>
                </div>
                <div className="service-deliverables">
                  <span className="mono-label">WORKING OUTPUTS</span>
                  <ul>
                    {service.deliverables.map((deliverable) => (
                      <li key={deliverable}><Check size={15} aria-hidden="true" />{deliverable}</li>
                    ))}
                  </ul>
                </div>
              </article>
            ))}
          </div>
          <div className="service-ai-note service-boundary-note">
            <span className="mono-label">SERVICE BOUNDARY</span>
            <p>Reusable integration and KPI systems, not undocumented custom labor. Fixed scope, named source owners, explicit formulas, acceptance evidence, and a subscription or Platform handoff are part of the engagement. Unsupported sources, frontend requirements, and execution paths are disclosed before the statement of work is signed.</p>
          </div>
        </div>
      </section>

      <section className="section kpi-contract-section">
        <div className="site-container kpi-contract-grid">
          <div className="kpi-contract-intro">
            <p className="mono-label">KPI ENGINEERING</p>
            <h2>A KPI is a contract, not just a number.</h2>
            <p>A useful operational measure carries its definition and evidence with it. We make the logic inspectable so teams can reconcile the number with the work underneath.</p>
          </div>
          <div className="kpi-contract-ledger">
            {kpiContract.map(([title, copy]) => (
              <article key={title}>
                <h3>{title}</h3>
                <p>{copy}</p>
              </article>
            ))}
          </div>
        </div>
        <div className="site-container kpi-examples">
          <div className="kpi-examples-heading">
            <span className="mono-label">ILLUSTRATIVE MEASURES</span>
            <p>Examples of what we can model. Final definitions are agreed against your data and operating model; these are not measured customer results.</p>
          </div>
          <div className="kpi-example-grid">
            {kpiExamples.map((group) => (
              <article key={group.area}>
                <h3>{group.area}</h3>
                <ul>
                  {group.measures.map((measure) => <li key={measure}>{measure}</li>)}
                </ul>
              </article>
            ))}
          </div>
        </div>
      </section>

      <section className="section section-light service-surfaces">
        <div className="site-container">
          <SectionTitle
            title="Use the operational picture where your team already works."
            copy="Workbench is one consumption surface, not a mandatory migration. Customer-owned clients can use the same Platform contracts without acquiring hidden authority."
          />
          <div className="surface-split">
            <Link className="surface-panel surface-platform" to="/workbench">
              <span className="mono-label">SPINE HUMAN WORKBENCH</span>
              <h3>A role-shaped operational view with the work attached.</h3>
              <p>Bring KPIs, queues, records, conversations, and decisions into a continuous human workflow. The Platform remains separate.</p>
              <span className="surface-link">Explore Human Workbench <ArrowRight size={18} /></span>
            </Link>
            <Link className="surface-panel surface-workbench" to="/platform">
              <span className="mono-label">YOUR OWN FRONTEND</span>
              <h3>Your experience. The same operational contracts.</h3>
              <p>Serve governed objects, KPI definitions, and evidence through released Platform APIs, SDKs, or supported MCP surfaces where available. The assessment confirms the route; entitlements remain explicit.</p>
              <span className="surface-link">Explore the client contracts <ArrowRight size={18} /></span>
            </Link>
          </div>
        </div>
      </section>

      <section className="section service-engagement-section">
        <div className="site-container">
          <SectionTitle
            title="A delivery sequence with evidence at each step."
            copy="Scope follows the operational outcome. No connector, KPI, workspace, or execution is treated as ready until the relevant service and evidence confirm it."
          />
          <div className="service-engagement-list">
            {serviceEngagement.map((step) => (
              <article key={step.number}>
                <span className="mono-label">{step.number}</span>
                <h3>{step.title}</h3>
                <p>{step.copy}</p>
              </article>
            ))}
          </div>
          <div className="service-ai-note">
            <span className="mono-label">OPTIONAL AI WORKFLOWS</span>
            <p>Add AI after the context is reliable. Twin can work from scoped operational context; consequential actions still require the configured proposal, approval, execution, independent readback, and audit path.</p>
          </div>
        </div>
      </section>

      <section className="assessment-cta">
        <div className="site-container assessment-cta-grid">
          <div className="assessment-cta-copy">
            <p className="mono-label">INTEGRATION &amp; KPI ASSESSMENT</p>
            <h2>Define the KPI system before you build it.</h2>
            <p>A two-week, fixed-scope assessment covering up to three source families, three KPI definitions, source lineage, feasibility, a current-state value baseline, and one consumption-surface recommendation.</p>
            <a className="button button-light" href={assessmentHref}>
              Request an assessment <ArrowUpRight size={17} aria-hidden="true" />
            </a>
            <p className="assessment-email-note">Opens a structured brief in your email client. Nothing is sent until you choose to send it.</p>
          </div>
          <div className="assessment-inputs">
            <span className="mono-label">WHAT TO BRING</span>
            {assessmentInputs.map(([title, copy]) => (
              <article key={title}>
                <h3>{title}</h3>
                <p>{copy}</p>
              </article>
            ))}
          </div>
        </div>
      </section>
    </>
  )
}
