import { Check } from 'lucide-react'
import { FinalCta, PageHero, SectionTitle } from '../components/Marketing'
import { kpiExamples, platformServices, serviceEngagement } from '../data/content'

const serviceNumber = (index: number) => String(index + 1).padStart(2, '0')

// The site uses HashRouter, so a "#slug" link would be read as a route. Scroll and focus instead.
const jumpTo = (slug: string) => {
  const target = document.getElementById(slug)
  target?.focus({ preventScroll: true })
  target?.scrollIntoView({ block: 'start' })
}

export default function Services() {
  return (
    <>
      <PageHero
        label="PLATFORM SERVICES"
        title="Connected tools. Measures you can act on."
        intro="Our team works alongside yours to map the systems, implement the connections, define the KPIs, and put the result where your people already work—starting with one business question, not a connector inventory."
      >
        <div className="service-index" role="group" aria-label="Jump to a service">
          {platformServices.map((service, index) => (
            <button type="button" key={service.slug} onClick={() => jumpTo(service.slug)}>
              <span aria-hidden="true">{serviceNumber(index)}</span>
              {service.label}
            </button>
          ))}
        </div>
      </PageHero>

      <section className="section section-light">
        <div className="site-container">
          <SectionTitle
            title="Four services. One connected outcome."
            copy="Use them together or one at a time. Every service starts from the business question and keeps source, ownership, and readiness visible."
          />
          <div className="service-list">
            {platformServices.map((service, index) => (
              <article key={service.slug} id={service.slug} className="service-entry" tabIndex={-1}>
                <div className="service-entry-copy">
                  <p className="mono-label">{serviceNumber(index)} · {service.label}</p>
                  <h3>{service.title}</h3>
                  <p>{service.summary}</p>
                  <div className="service-question">
                    <span>WE START BY ASKING</span>
                    <p>{service.question}</p>
                  </div>
                </div>
                <div className="service-entry-detail">
                  <div>
                    <h4>What we deliver</h4>
                    <ul>
                      {service.deliverables.map((item) => (
                        <li key={item}><Check size={15} aria-hidden="true" />{item}</li>
                      ))}
                    </ul>
                  </div>
                  <div>
                    <h4>What changes</h4>
                    <ul>
                      {service.outcomes.map((item) => (
                        <li key={item}><Check size={15} aria-hidden="true" />{item}</li>
                      ))}
                    </ul>
                  </div>
                </div>
              </article>
            ))}
          </div>
        </div>
      </section>

      <section className="section">
        <div className="site-container">
          <SectionTitle
            title="Start small. Prove it. Then extend."
            copy="Every engagement follows the same path: one business question, the smallest useful flow, a measure its owner trusts, and deliberate expansion from there."
          />
          <div className="workday-line">
            {serviceEngagement.map((step) => (
              <article key={step.label}>
                <span className="mono-label">{step.label}</span>
                <h3>{step.title}</h3>
                <p>{step.description}</p>
              </article>
            ))}
          </div>
        </div>
      </section>

      <section className="section projection-section">
        <div className="site-container">
          <SectionTitle
            title="KPIs with a source, an owner, and a next action."
            copy="Illustrative starting points by operating area. Each definition, formula, and owner is agreed with your team before a number is trusted."
          />
          <div className="kpi-ledger">
            {kpiExamples.map((example) => (
              <article key={example.domain}>
                <h3>{example.domain}</h3>
                <dl>
                  <div><dt>MEASURES</dt><dd>{example.measures}</dd></div>
                  <div><dt>SOURCES</dt><dd>{example.sources}</dd></div>
                </dl>
              </article>
            ))}
          </div>
        </div>
      </section>

      <FinalCta
        title="Bring one business question. We’ll scope the first flow."
        copy="Tell us which applications hold the signals and which decision needs to improve. We’ll map the first integration, KPI, and working surface with you."
      />
    </>
  )
}
