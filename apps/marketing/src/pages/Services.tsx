import { ArrowRight, Check } from 'lucide-react'
import { useSearchParams } from 'react-router'
import { ContactLink, FinalCta, PageHero, SectionTitle, TextLink } from '../components/Marketing'
import { kpiExamples, platformServices, serviceEngagement } from '../data/content'

const consumptionSurfaces = [
  {
    name: 'Human Workbench',
    description: 'Role-aware operational views that bring KPIs, source context, priorities, and follow-through together.',
  },
  {
    name: 'Your frontend',
    description: 'Customer-specific applications and embedded experiences built on the same Platform APIs, SDKs, and events.',
  },
  {
    name: 'AI hosts',
    description: 'Approved AI clients working with scoped business context and tools through the authenticated MCP boundary.',
  },
  {
    name: 'Headless workflows',
    description: 'APIs, webhooks, events, and scheduled processes for teams that need the Platform without another destination.',
  },
]

export default function Services() {
  const [searchParams, setSearchParams] = useSearchParams()
  const requestedService = searchParams.get('service')
  const active = platformServices.find((service) => service.slug === requestedService) ?? platformServices[0]

  return (
    <>
      <PageHero
        label="PLATFORM SERVICES"
        title="Keep your applications. Make them mean more."
        intro="Integration architecture, connector implementation, and KPI intelligence for organizations that want more value from their current stack. Use the result in Workbench, your own frontend, or an approved AI host."
      >
        <div className="service-hero-flow" aria-label="From existing applications to operational outcomes">
          <div><span>YOUR STACK</span><strong>Existing applications</strong></div>
          <ArrowRight aria-hidden="true" />
          <div><span>OUR WORK</span><strong>Integration + KPI services</strong></div>
          <ArrowRight aria-hidden="true" />
          <div><span>YOUR OUTCOME</span><strong>Context people can act on</strong></div>
        </div>
      </PageHero>

      <section className="section section-light">
        <div className="site-container">
          <SectionTitle
            title="The platform and the work to make it useful."
            copy="You do not need to buy a generic transformation programme. Start with one operational question and choose the service needed to answer it from your existing systems."
          />
          <div className="service-explorer">
            <div className="service-tabs" role="group" aria-label="Choose a Platform service">
              {platformServices.map((service) => (
                <button
                  type="button"
                  key={service.slug}
                  className={active.slug === service.slug ? 'is-active' : ''}
                  aria-pressed={active.slug === service.slug}
                  onClick={() => setSearchParams({ service: service.slug })}
                >
                  <span>{service.label}</span><ArrowRight size={18} aria-hidden="true" />
                </button>
              ))}
            </div>
            <article className="service-detail" key={active.slug} aria-live="polite">
              <p className="mono-label">{active.label}</p>
              <h2>{active.title}</h2>
              <p className="service-summary">{active.summary}</p>
              <div className="service-question">
                <span>THE WORKING QUESTION</span>
                <p>{active.question}</p>
              </div>
              <div className="service-detail-grid">
                <div>
                  <h3>What we deliver</h3>
                  <ul className="service-check-list">
                    {active.deliverables.map((item) => <li key={item}><Check size={16} aria-hidden="true" />{item}</li>)}
                  </ul>
                </div>
                <div>
                  <h3>What changes for you</h3>
                  <ul className="service-check-list">
                    {active.outcomes.map((item) => <li key={item}><Check size={16} aria-hidden="true" />{item}</li>)}
                  </ul>
                </div>
              </div>
              <ContactLink className="button button-primary">Discuss this service</ContactLink>
            </article>
          </div>
        </div>
      </section>

      <section className="section service-kpi-section">
        <div className="site-container service-kpi-grid">
          <div className="service-kpi-intro">
            <p className="mono-label">MEANINGFUL KPI, NOT ANOTHER DASHBOARD</p>
            <h2>A number is useful when its meaning travels with it.</h2>
            <p>Every KPI engagement establishes the definition, business owner, source coverage, freshness, and operational response. That context remains available when someone asks why the number changed.</p>
            <div className="kpi-definition-line" aria-label="KPI definition components">
              {['Definition', 'Owner', 'Sources', 'Freshness', 'Next action'].map((item) => <span key={item}>{item}</span>)}
            </div>
          </div>
          <div className="kpi-example-list">
            {kpiExamples.map((example) => (
              <article key={example.domain}>
                <h3>{example.domain}</h3>
                <p>{example.measures}</p>
                <span>{example.sources}</span>
              </article>
            ))}
          </div>
        </div>
      </section>

      <section className="section section-light">
        <div className="site-container">
          <SectionTitle
            title="One integration. More than one place to use it."
            copy="The Platform serves the complete need underneath. The experience on top can be ours, yours, or an authorized combination of both."
          />
          <div className="service-surface-grid">
            {consumptionSurfaces.map((surface) => (
              <article key={surface.name}>
                <h3>{surface.name}</h3>
                <p>{surface.description}</p>
              </article>
            ))}
          </div>
          <div className="service-contract-line">
            <span>SAME TENANT</span><span>SAME ACCESS POLICY</span><span>SAME SOURCE CONTEXT</span><span>SAME KPI DEFINITIONS</span>
          </div>
        </div>
      </section>

      <section className="section engagement-section">
        <div className="site-container">
          <SectionTitle
            title="A focused engagement, not a rip-and-replace programme."
            copy="Begin with a narrow, measurable result. Expand only after the source, definition, and operating value are clear."
          />
          <div className="engagement-steps">
            {serviceEngagement.map((step, index) => (
              <article key={step.label}>
                <p className="mono-label">{String(index + 1).padStart(2, '0')} · {step.label}</p>
                <h3>{step.title}</h3>
                <p>{step.description}</p>
              </article>
            ))}
          </div>
        </div>
      </section>

      <section className="section practitioner-section">
        <div className="site-container practitioner-grid">
          <div>
            <p className="mono-label">INTEGRATION-LED BY PRACTICE</p>
            <h2>Architecture experience stays in the delivery conversation.</h2>
          </div>
          <div>
            <p>SpineWorkspace is founded by an enterprise customer-success and integration architect. The service is grounded in the practical work of connecting business systems, establishing ownership, handling operational edge cases, and making the result usable by the team.</p>
            <p>You speak directly with someone who can connect the business requirement to the API boundary, the data flow, the KPI definition, and the final experience.</p>
            <TextLink to="/company">Read our approach</TextLink>
          </div>
        </div>
      </section>

      <FinalCta
        title="Bring the apps you have and the KPI you need."
        copy="We’ll map the source systems, access boundaries, integration work, and best place to use the result—Workbench, your frontend, or both."
      />
    </>
  )
}
