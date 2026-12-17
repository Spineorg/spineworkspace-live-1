import { ArrowUpRight } from 'lucide-react'
import { contactHref } from '../data/content'
import { companyPrinciples } from '../data/content'
import { FinalCta, PageHero, SectionTitle, TextLink } from '../components/Marketing'

export default function Company() {
  return (
    <>
      <PageHero
        label="SPINE INNOVTECH · COMPANY"
        title="We’re building for the space between your tools."
        intro="Spine InnovTech builds SpineWorkspace for the space where context gets lost, KPIs become hard to trust, and people become the integration layer. The goal is continuity without forcing customers to replace the systems that already hold the work."
      >
        <div className="company-hero-statement">
          <span className="mono-label">CUSTOMER ZERO</span>
          <p>We test the operating model against our own work before asking another organization to trust it.</p>
        </div>
      </PageHero>

      <section className="section section-light company-story">
        <div className="site-container company-story-grid">
          <div>
            <p className="mono-label">WHY SPINEWORKSPACE</p>
            <h2>Software multiplied. Continuity did not.</h2>
          </div>
          <div className="company-story-copy">
            <p>Teams gained a system for every function, a model for every task, and an interface for every workflow. The operational story still depends on people copying context between them.</p>
            <p>Spine InnovTech is building the shared platform and optional working surfaces that keep that story intact—from the authorized source record and KPI definition to the AI proposal and verified outcome.</p>
            <p>Our service is integration-led because that is our founder’s background: integration architecture, customer success, connecting enterprise applications, shaping reliable data flows, and making customer-facing work easier to operate. That experience informs Platform Services; it is not presented as a SpineWorkspace customer result.</p>
            <TextLink to="/services">See the integration-led service</TextLink>
          </div>
        </div>
      </section>

      <section className="section principles-section">
        <div className="site-container">
          <SectionTitle
            title="The principles behind the product."
            copy="These are architectural choices and product constraints, not slogans added after the fact."
          />
          <div className="principles-list">
            {companyPrinciples.map((principle) => (
              <article key={principle.title}>
                <h3>{principle.title}</h3>
                <p>{principle.description}</p>
              </article>
            ))}
          </div>
        </div>
      </section>

      <section className="section customer-zero-section">
        <div className="site-container customer-zero-grid">
          <div>
            <p className="mono-label">BUILT FROM CUSTOMER ZERO</p>
            <h2>Different operating profiles. The same honesty about readiness.</h2>
            <p>Development, Customer Zero, and External Customer discovery remain separate. Each profile must produce the evidence required for its own runtime boundary.</p>
          </div>
          <div className="profile-ledger">
            <div><span>DEVELOPMENT</span><p>Profile and kind-specific evidence for building and validating capabilities.</p></div>
            <div><span>CUSTOMER ZERO</span><p>Our own operating environment, with tenant-isolation evidence required.</p></div>
            <div><span>EXTERNAL CUSTOMER</span><p>Tenant isolation and readback verification before readiness is claimed.</p></div>
          </div>
        </div>
      </section>

      <section className="section section-light company-contact">
        <div className="site-container company-contact-grid">
          <div>
            <p className="mono-label">TALK TO THE BUILDERS</p>
            <h2>Start with the operational problem, not a feature checklist.</h2>
          </div>
          <div>
            <p>We’ll ask where the record lives, where the conversation happens, who makes the decision, and how the outcome should be verified.</p>
            <a className="button button-primary" href={contactHref}>Start the conversation <ArrowUpRight size={17} /></a>
          </div>
        </div>
      </section>

      <FinalCta
        title="Let’s make one workflow continuous."
        copy="Bring the broken handoff, the scattered decision, or the AI workflow that needs a reliable operational thread."
      />
    </>
  )
}
