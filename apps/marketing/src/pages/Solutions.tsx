import { ArrowRight, Check } from 'lucide-react'
import { useSearchParams } from 'react-router'
import { ContactLink, FinalCta, PageHero, SectionTitle } from '../components/Marketing'
import { solutions } from '../data/content'

export default function Solutions() {
  const [searchParams, setSearchParams] = useSearchParams()
  const requestedRole = searchParams.get('role')
  const active = solutions.find((solution) => solution.slug === requestedRole) ?? solutions[0]

  return (
    <>
      <PageHero
        label="SOLUTIONS"
        title="One shared context. Different operational views."
        intro="SpineWorkspace adapts the working surface to the role, department, and industry while keeping the records, knowledge, decisions, and outcomes connected underneath."
      >
        <div className="solution-domain-ribbon">
          {['ACCOUNT SUCCESS', 'BUSINESS OPS', 'FOUNDER OPS', 'REVENUE', 'PRODUCT', 'ENGINEERING', 'SUPPORT'].map((domain) => <span key={domain}>{domain}</span>)}
        </div>
      </PageHero>

      <section className="section section-light solution-explorer-section">
        <div className="site-container">
          <SectionTitle
            title="Start with the work you need to move."
            copy="Choose an operational area to see how the same Platform and Workbench primitives become a focused working experience."
          />
          <div className="solution-explorer">
            <div className="solution-tabs" role="group" aria-label="Choose an operational area">
              {solutions.map((solution) => (
                <button
                  type="button"
                  key={solution.slug}
                  className={active.slug === solution.slug ? 'is-active' : ''}
                  aria-pressed={active.slug === solution.slug}
                  onClick={() => setSearchParams({ role: solution.slug })}
                >
                  <span>{solution.label}</span><ArrowRight size={18} aria-hidden="true" />
                </button>
              ))}
            </div>
            <article className="solution-detail" key={active.slug} aria-live="polite">
              <p className="mono-label">{active.label}</p>
              <h2>{active.headline}</h2>
              <p className="solution-summary">{active.summary}</p>
              <div className="solution-objects">
                <h3>Operational objects</h3>
                <div>{active.objects.map((object) => <span key={object}>{object}</span>)}</div>
              </div>
              <div className="solution-flow">
                <h3>A continuous workflow</h3>
                <ol>
                  {active.flow.map((step) => <li key={step}><Check size={15} aria-hidden="true" />{step}</li>)}
                </ol>
              </div>
              <div className="solution-outcome">
                <span>THE OUTCOME</span>
                <p>{active.outcome}</p>
              </div>
              <ContactLink className="button button-primary">Map this workflow</ContactLink>
            </article>
          </div>
        </div>
      </section>

      <section className="section projection-section">
        <div className="site-container">
          <SectionTitle
            title="Different views. The same operational depth."
            copy="Every projection can bring together the working primitives the role needs instead of reducing the experience to a dashboard and a chat box."
          />
          <div className="primitive-ledger">
            {[
              ['Views', 'The operational lens for the current role and object.'],
              ['Canvas', 'A flexible space for analysis, planning, and structured work.'],
              ['Skills & agents', 'Reusable capabilities that work within the permitted context.'],
              ['Workflows & pipelines', 'The movement of work, events, records, and operational data.'],
              ['Twin', 'A continuity-aware representative that prepares and supports the work.'],
              ['Operational objects', 'The accounts, cases, tasks, decisions, releases, and records that matter.'],
            ].map(([name, description]) => (
              <div key={name}><span>{name}</span><p>{description}</p></div>
            ))}
          </div>
        </div>
      </section>

      <FinalCta
        title="Your operating model does not need a generic template."
        copy="Tell us which role, records, and decisions define the work. We’ll show you the connected projection."
      />
    </>
  )
}
