import { ArrowUpRight } from 'lucide-react'
import { contactHref } from '../data/content'
import { companyPrinciples } from '../data/content'
import { FinalCta, PageHero, SectionTitle, TextLink } from '../components/Marketing'

export default function Company() {
  return (
    <>
      <PageHero
        label="COMPANY"
        title="We’re building for the space between your tools."
        intro="That is where context gets lost, decisions become hard to trace, and people become the integration layer. SpineWorkspace exists to maintain continuity across that space."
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
            <p>We are building the shared platform and human working surfaces that keep that story intact—from the source record to the AI proposal to the verified outcome.</p>
          </div>
        </div>
      </section>

      <section className="section company-practice-section">
        <div className="site-container company-practice-grid">
          <div>
            <p className="mono-label">INTEGRATION-LED FROM EXPERIENCE</p>
            <h2>The person mapping the business problem understands the integration behind it.</h2>
          </div>
          <div className="company-practice-copy">
            <p>SpineWorkspace is founded by an enterprise customer-success and integration architect. That background shapes how we work: understand the operating decision, identify the systems of record, establish the API and access boundaries, and make the resulting KPI useful where people work.</p>
            <p>The same team can provide the Platform and the implementation service, so integration architecture does not get handed off as somebody else’s problem.</p>
            <TextLink to="/services">See Platform Services</TextLink>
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
