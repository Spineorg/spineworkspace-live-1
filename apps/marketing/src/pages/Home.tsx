import { ArrowRight, Plus } from 'lucide-react'
import { Link } from 'react-router'
import { ContactLink, FinalCta, SectionTitle, TextLink } from '../components/Marketing'
import { ContinuityMap, EvidenceStates, PlatformPreview } from '../components/ProductVisuals'
import { getProductAppHref } from '../data/app-entry-links'
import { platformServices, solutions } from '../data/content'

const faqs = [
  {
    question: 'Is SpineWorkspace another AI chat tool?',
    answer:
      'No. Agentic Home gives Twin, agents, models, tools, and knowledge a working console. The wider Platform also handles connections, context, execution, evidence, developers, and administration.',
  },
  {
    question: 'Does it replace our existing tools?',
    answer:
      'No. SpineWorkspace connects the tools that already hold your operational records and conversations. Use Platform independently, give teams the separate Workspace app, or build your own client on the same contracts.',
  },
  {
    question: 'Can AI act on its own?',
    answer:
      'AI can prepare work, retrieve context, and draft actions. Consequential execution follows an explicit proposal, the applicable approval policy, and independent verification before the outcome is reconciled.',
  },
  {
    question: 'Can we bring our own models and AI hosts?',
    answer:
      'Yes. Connected AI hosts, model routing, prompts, evaluations, and tool access are part of the Platform. Your operational context remains scoped to your organization, workspace, and user permissions.',
  },
]

export default function Home() {
  const entries = [
    {
      id: 'workspace',
      audience: 'For everyday work',
      title: 'Open Workspace',
      description: 'Continue into role-aware work views and the context your organization has authorized.',
      href: getProductAppHref('workspace'),
      missingSetting: 'VITE_WORKSPACE_APP_URL',
      className: 'app-entry-card-workspace',
    },
    {
      id: 'platform',
      audience: 'For founders, administrators, and integration experts',
      title: 'Configure Platform',
      description: 'Set up organization access, connected systems, capabilities, and governance.',
      href: getProductAppHref('platform'),
      missingSetting: 'VITE_PLATFORM_APP_URL',
      className: 'app-entry-card-platform',
    },
  ]

  return (
    <>
      <section className="home-hero">
        <div className="site-container">
          <div className="home-hero-grid">
            <div className="home-hero-title">
              <p className="mono-label">YOUR APPLICATIONS · CONNECTED CONTEXT · MEANINGFUL KPIs</p>
              <h1>Work moves.<br />Context moves with it.</h1>
            </div>
            <div className="home-hero-copy">
              <p>
                Connect the applications you already use, turn their signals into meaningful KPIs, and carry the full business context into Workspace, your own frontend, or an approved AI host.
              </p>
            </div>
          </div>
          <section className="app-entry-choices" aria-labelledby="app-entry-heading">
            <p className="mono-label">START HERE</p>
            <h2 id="app-entry-heading">Where do you want to start?</h2>
            <div className="app-entry-grid">
              {entries.map((entry) => {
                const contents = (
                  <>
                    <div className="app-entry-card-copy">
                      <span className="app-entry-audience">{entry.audience}</span>
                      <h3 id={`app-entry-${entry.id}-title`}>{entry.title}</h3>
                      <p>{entry.description}</p>
                      {!entry.href && (
                        <span id={`app-entry-${entry.id}-unavailable`} className="app-entry-unavailable">Configure {entry.missingSetting} with the production app URL to enable this link.</span>
                      )}
                    </div>
                    {entry.href && (
                      <span className="app-entry-action">
                        Continue <ArrowRight size={19} aria-hidden="true" />
                      </span>
                    )}
                  </>
                )

                return entry.href ? (
                  <a key={entry.id} className={`app-entry-card ${entry.className}`} href={entry.href}>
                    {contents}
                  </a>
                ) : (
                  <div
                    key={entry.id}
                    className={`app-entry-card is-unavailable ${entry.className}`}
                    role="group"
                    aria-disabled="true"
                    aria-labelledby={`app-entry-${entry.id}-title`}
                    aria-describedby={`app-entry-${entry.id}-unavailable`}
                  >
                    {contents}
                  </div>
                )
              })}
            </div>
            <p className="app-entry-note">Both apps use the existing sign-in and server-side access checks.</p>
          </section>
          <PlatformPreview />
          <div className="tool-ribbon" aria-label="Systems SpineWorkspace can connect">
            <span>CRM</span><i />
            <span>EMAIL</span><i />
            <span>MEETINGS</span><i />
            <span>DOCUMENTS</span><i />
            <span>CHAT</span><i />
            <span>TICKETS</span><i />
            <span>MODELS</span>
          </div>
        </div>
      </section>

      <section className="section section-light">
        <div className="site-container outcome-grid">
          <div>
            <p className="mono-label">THE OPERATIONAL THREAD</p>
            <h2>Stop rebuilding the story around the work.</h2>
          </div>
          <div className="outcome-copy">
            <p>
              Your CRM knows the account. Your inbox knows the conversation. Your meeting notes know the decision. SpineWorkspace keeps those truths linked, so the next person—or the next AI session—starts with the whole picture.
            </p>
            <p>
              Not another destination demanding attention. A shared operational context that travels with the work.
            </p>
          </div>
          <div className="thread-primitives">
            <div><span>RECORD</span><h3>What is true</h3><p>Operational objects stay linked to their sources.</p></div>
            <div><span>CONTEXT</span><h3>What matters now</h3><p>Knowledge and memory arrive scoped to the task.</p></div>
            <div><span>ACTION</span><h3>What happens next</h3><p>Twin prepares work with its evidence attached.</p></div>
            <div><span>OUTCOME</span><h3>What actually changed</h3><p>Readback and reconciliation close the loop.</p></div>
          </div>
        </div>
      </section>

      <section className="section home-services-section">
        <div className="site-container home-services-grid">
          <div className="home-services-intro">
            <p className="mono-label">PLATFORM SERVICES</p>
            <h2>Keep your stack. Get to the KPI that matters.</h2>
            <p>You may not need another product destination. You may need the applications you already own to share the right context and answer an operational question. We provide both the Platform and the integration work.</p>
            <TextLink to="/services">Explore all Platform Services</TextLink>
          </div>
          <div className="home-service-list">
            {platformServices.map((service) => (
              <Link key={service.slug} to={`/services?service=${service.slug}`}>
                <span>{service.label}</span>
                <p>{service.question}</p>
                <ArrowRight size={20} aria-hidden="true" />
              </Link>
            ))}
          </div>
          <div className="home-service-outcome">
            <span>EXISTING APPLICATIONS</span><ArrowRight aria-hidden="true" />
            <span>CONNECTED BUSINESS CONTEXT</span><ArrowRight aria-hidden="true" />
            <span>WORKBENCH OR YOUR FRONTEND</span>
          </div>
        </div>
      </section>

      <section className="section continuity-section">
        <div className="site-container">
          <SectionTitle
            title="One thread. Five distinct responsibilities."
            copy="Move through the loop to see how SpineWorkspace connects discovery, context, work, decisions, and proof—without collapsing them into a vague promise of automation."
          />
          <ContinuityMap />
        </div>
      </section>

      <section className="section section-light surfaces-section">
        <div className="site-container">
          <SectionTitle
            title="One platform. Different ways to work."
            copy="Platform configures the shared context. Workspace gives people a dedicated place to use it. Both apps keep their own entry points and access checks."
          />
          <div className="surface-split">
            <Link className="surface-panel surface-platform" to="/platform">
              <span className="mono-label">SPINE PLATFORM</span>
              <h3>The operational control plane.</h3>
              <p>Connections, capabilities, context, memory, models, execution, observability, developers, and administration.</p>
              <span className="surface-link">Explore the Platform <ArrowRight size={19} /></span>
            </Link>
            <Link className="surface-panel surface-workbench" to="/workbench">
              <span className="mono-label">SPINE WORKSPACE · HUMAN WORKBENCH</span>
              <h3>The dedicated app for the person doing the work.</h3>
              <p>Home, My Work, Inbox, Tasks, Communications, Personal knowledge, and role-specific operational views.</p>
              <span className="surface-link">Explore Workspace <ArrowRight size={19} /></span>
            </Link>
          </div>
          <div className="composition-line">
            <span>PLATFORM ALONE</span>
            <span>PLATFORM + WORKSPACE</span>
            <span>YOUR OWN CLIENT</span>
            <p>Same contracts. No authority invented by the interface.</p>
          </div>
        </div>
      </section>

      <section className="section evidence-section">
        <div className="site-container">
          <div className="evidence-heading">
            <p className="mono-label">EVIDENCE, NOT THEATRE</p>
            <h2>The system shows what it knows—and what it does not.</h2>
            <p>Healthy never has to mean “we hope so.” Every important state names the evidence behind it.</p>
          </div>
          <EvidenceStates />
        </div>
      </section>

      <section className="section section-light solutions-preview">
        <div className="site-container solutions-preview-grid">
          <div className="solutions-preview-intro">
            <p className="mono-label">ROLE-SHAPED WORK</p>
            <h2>The same spine.<br />A different operational view.</h2>
            <p>Role, department, industry, and workspace policy shape the projection. The underlying context stays connected.</p>
            <TextLink to="/solutions">Explore all solutions</TextLink>
          </div>
          <div className="solution-link-list">
            {solutions.slice(0, 4).map((solution) => (
              <Link key={solution.slug} to={`/solutions?role=${solution.slug}`}>
                <span>{solution.label}</span>
                <p>{solution.outcome}</p>
                <ArrowRight size={20} aria-hidden="true" />
              </Link>
            ))}
          </div>
        </div>
      </section>

      <section className="section faq-section">
        <div className="site-container faq-grid">
          <div>
            <p className="mono-label">THE PRACTICAL QUESTIONS</p>
            <h2>Before you connect the first system.</h2>
            <p>Need to discuss a specific environment?</p>
            <ContactLink className="text-link">Ask the product team</ContactLink>
          </div>
          <div className="faq-list">
            {faqs.map((faq) => (
              <details key={faq.question}>
                <summary>{faq.question}<Plus size={20} aria-hidden="true" /></summary>
                <p>{faq.answer}</p>
              </details>
            ))}
          </div>
        </div>
      </section>

      <FinalCta />
    </>
  )
}
