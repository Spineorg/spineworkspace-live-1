import { ArrowRight } from 'lucide-react'
import { Link } from 'react-router'
import { FinalCta, PageHero, SectionTitle, TextLink } from '../components/Marketing'
import { EvidenceStates } from '../components/ProductVisuals'
import { platformCapabilities } from '../data/content'

const lifecycle = [
  ['Available', 'Visible in a catalogue'],
  ['Installed', 'Present in the workspace'],
  ['Bound', 'Linked to scoped resources'],
  ['Enabled', 'Configuration is active'],
  ['Healthy', 'An observation supports health'],
  ['Authorized', 'Effective policy permits it'],
  ['Executable', 'Ready for a scoped run'],
]

export default function Platform() {
  return (
    <>
      <PageHero
        label="SPINE PLATFORM"
        title="The operational platform beneath the work."
        intro="One control plane for connections, context, agentic work, execution, evidence, and administration. Each responsibility stays distinct; the operational thread stays connected."
      >
        <div className="platform-hero-flow" aria-label="Platform operational flow">
          <span>DISCOVER</span><ArrowRight aria-hidden="true" />
          <span>CONNECT</span><ArrowRight aria-hidden="true" />
          <span>ASSEMBLE</span><ArrowRight aria-hidden="true" />
          <span>WORK</span><ArrowRight aria-hidden="true" />
          <span>VERIFY</span>
        </div>
      </PageHero>

      <section className="section section-light">
        <div className="site-container">
          <SectionTitle
            title="Everything required to carry work through."
            copy="The Platform brings integration, living context, AI, and operational evidence into one governed runtime without hiding the boundaries between them."
          />
          <div className="capability-grid">
            {platformCapabilities.map((capability) => (
              <article key={capability.title}>
                <h3>{capability.title}</h3>
                <p>{capability.description}</p>
                <ul>
                  {capability.items.map((item) => <li key={item}>{item}</li>)}
                </ul>
              </article>
            ))}
          </div>
        </div>
      </section>

      <section className="section platform-services-bridge">
        <div className="site-container platform-services-grid">
          <div>
            <p className="mono-label">PLATFORM + PRACTITIONER SERVICES</p>
            <h2>Software alone does not finish the integration.</h2>
          </div>
          <div className="platform-services-copy">
            <p>We help you map the application landscape, implement the connections, define meaningful KPIs, and deliver the result through Workbench or your own frontend. Your systems of record stay in place.</p>
            <div className="platform-service-list">
              <span>Integration architecture</span>
              <span>Connector implementation</span>
              <span>KPI intelligence</span>
              <span>Workbench & frontend enablement</span>
            </div>
            <TextLink to="/services">Explore Platform Services</TextLink>
          </div>
        </div>
      </section>

      <section className="section lifecycle-section">
        <div className="site-container lifecycle-grid">
          <div className="lifecycle-copy">
            <p className="mono-label">LIFECYCLE CLARITY</p>
            <h2>A state is not a synonym.</h2>
            <p>Finding a connector does not install it. Installing it does not authorize it. A green-looking catalogue tile is not proof that a capability can execute.</p>
            <p>SpineWorkspace keeps every gate visible, so teams can see exactly where readiness stops and what must happen next.</p>
          </div>
          <div className="lifecycle-list">
            {lifecycle.map(([name, description]) => (
              <div key={name}>
                <span>{name}</span>
                <p>{description}</p>
              </div>
            ))}
          </div>
        </div>
      </section>

      <section className="section evidence-section">
        <div className="site-container">
          <div className="evidence-heading">
            <p className="mono-label">DECLARED / OBSERVED / EXECUTED</p>
            <h2>Three kinds of truth. Never blurred.</h2>
            <p>Operational confidence comes from knowing which kind of evidence you are looking at.</p>
          </div>
          <EvidenceStates />
        </div>
      </section>

      <section className="section section-light">
        <div className="site-container composition-grid">
          <div>
            <p className="mono-label">COMPOSITION, NOT LOCK-IN</p>
            <h2>Use the surface that fits. Keep the contracts underneath.</h2>
          </div>
          <div className="composition-options">
            <article><h3>Platform alone</h3><p>Run headless with the Platform Console for integration, context, agentic work, and operations.</p></article>
            <article><h3>Platform + Human Workbench</h3><p>Add a separate, registered, entitlement-driven destination for daily human work.</p><Link to="/workbench">See the Workbench <ArrowRight size={16} /></Link></article>
            <article><h3>Your own client</h3><p>Build a customer-specific experience on the same contracts. Registration alone never grants access.</p></article>
          </div>
        </div>
      </section>

      <FinalCta
        title="Start with the applications you already have."
        copy="Bring the business question, the source systems, and the KPI you need. We’ll map the integration work and the right place to use the result."
      />
    </>
  )
}
