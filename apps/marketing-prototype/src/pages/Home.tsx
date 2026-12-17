import { ArrowRight, Plus } from 'lucide-react'
import { Link } from 'react-router'
import { ContactLink, FinalCta, SectionTitle, TextLink } from '../components/Marketing'
import { ContinuityMap, EvidenceStates, PlatformPreview } from '../components/ProductVisuals'
import { assessmentHref, solutions } from '../data/content'

const faqs = [
  {
    question: 'Is SpineWorkspace another AI chat tool?',
    answer:
      'No. Agentic Home gives Twin, agents, models, tools, and knowledge a working console. The wider Platform also handles connections, context, execution, evidence, developers, and administration.',
  },
  {
    question: 'Does it replace our existing tools?',
    answer:
      'No. SpineWorkspace connects the tools that already hold your operational records and conversations. Use the Platform on its own, add the separate Human Workbench, or build your own client on the same contracts.',
  },
  {
    question: 'We already have integrations. What changes?',
    answer:
      'Connections remain enabling infrastructure. SpineWorkspace uses authorized sources to assemble business context, define role-aware KPIs, support the work, and preserve the resulting decisions and outcomes. It does not require you to replace your existing integration stack.',
  },
  {
    question: 'Do we need to move our dashboards or frontend?',
    answer:
      'No. Platform Services can deliver operational KPIs and views in Human Workbench or through your customer-owned frontend. Both use the same Platform contracts; the choice of consumption surface does not change where authority lives.',
  },
  {
    question: 'Can AI act on its own?',
    answer:
      'AI can prepare work, retrieve context, and draft actions. Consequential execution follows an explicit proposal, the applicable approval policy, and independent verification before the outcome is reconciled.',
  },
  {
    question: 'Will it work with our applications and AI host?',
    answer:
      'That depends on the supported route, permissions, and current release evidence. The Integration & KPI Assessment confirms the source, host, and consumption-surface requirements before they enter scope; no universal compatibility is assumed.',
  },
]

export default function Home() {
  return (
    <>
      <section className="home-hero">
        <div className="site-container">
          <div className="home-hero-grid">
            <div className="home-hero-title">
              <p className="mono-label">SOURCE SYSTEMS STAY AUTHORITATIVE · AUTHORITY STAYS WITH PEOPLE · CONTEXT STAYS WITH THE WORK</p>
              <h1>Existing apps.<br />Meaningful KPIs.<br />Your surface.</h1>
            </div>
            <div className="home-hero-copy">
              <p>
                Keep the applications you already use. Spine Platform connects authorized sources, defines business-model- and role-aware KPIs with traceable lineage, and serves them through Human Workbench or your own frontend.
              </p>
              <div className="hero-actions">
                <a className="button button-light" href={assessmentHref}>
                  Book an Integration &amp; KPI Assessment <ArrowRight size={17} aria-hidden="true" />
                </a>
                <TextLink to="/platform">See how the Platform works</TextLink>
              </div>
            </div>
          </div>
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
            <h2>Start with one KPI gap, not a system replacement.</h2>
            <p>Begin with a fixed-scope Integration &amp; KPI Assessment, then activate sources, reconcile the measures, and render the same authorized contract in Human Workbench or your own frontend. Services accelerate the first proof; the Platform carries the recurring operating value.</p>
            <TextLink to="/services">See the five Platform Services</TextLink>
          </div>
          <div className="home-service-path">
            <article>
              <span className="mono-label">01 · ASSESS</span>
              <h3>One decision and its current baseline</h3>
              <p>Map the KPI gap, records, source owners, access path, and value hypothesis before implementation.</p>
            </article>
            <article>
              <span className="mono-label">02 · ACTIVATE</span>
              <h3>Observed sources and reconciled KPIs</h3>
              <p>Make the formula, lineage, owner, freshness, and exception behavior explicit and testable.</p>
            </article>
            <article>
              <span className="mono-label">03 · RENDER</span>
              <h3>Workbench or your frontend</h3>
              <p>Serve the same governed operational picture through the surface that fits your team.</p>
            </article>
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
            copy="The Platform is the product. Every interface is a client with its own boundary, registration, and entitlement."
          />
          <div className="surface-split">
            <Link className="surface-panel surface-platform" to="/platform">
              <span className="mono-label">SPINE PLATFORM</span>
              <h3>The operational control plane.</h3>
              <p>Connections, capabilities, context, memory, models, execution, observability, developers, and administration.</p>
              <span className="surface-link">Explore the Platform <ArrowRight size={19} /></span>
            </Link>
            <Link className="surface-panel surface-workbench" to="/workbench">
              <span className="mono-label">HUMAN WORKBENCH</span>
              <h3>A separate surface for the person doing the work.</h3>
              <p>Home, My Work, Inbox, Tasks, Communications, Personal knowledge, and role-specific operational views.</p>
              <span className="surface-link">See the Workbench <ArrowRight size={19} /></span>
            </Link>
          </div>
          <div className="composition-line">
            <span>PLATFORM ALONE</span>
            <span>PLATFORM + WORKBENCH</span>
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
            <p className="mono-label">INITIAL WORKFLOW FOCUS</p>
            <h2>Prove one account or technical decision.</h2>
            <p>Start with Account Success or Technical Account Success: recurring work where fragmented context, KPI lineage, and handoffs have visible operational value.</p>
            <TextLink to="/solutions">Explore the focused evaluations</TextLink>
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
