import { ArrowRight, Check } from 'lucide-react'
import { useSearchParams } from 'react-router'
import { ContactLink, FinalCta, PageHero, SectionTitle } from '../components/Marketing'
import { assessmentHref, evaluationPackages, solutions } from '../data/content'

export default function Solutions() {
  const [searchParams, setSearchParams] = useSearchParams()
  const requestedRole = searchParams.get('role')
  const active = solutions.find((solution) => solution.slug === requestedRole) ?? solutions[0]

  return (
    <>
      <PageHero
        label="SOLUTIONS · INITIAL WORKFLOW FOCUS"
        title="Prove the value in one account or technical decision."
        intro="Start with Account Success or Technical Account Success: recurring workflows where fragmented records, unreliable KPIs, and lost handoffs have visible business impact. The same Platform and Workbench contracts carry each evaluation."
      >
        <div className="solution-domain-ribbon">
          {['ACCOUNT SUCCESS', 'TECHNICAL ACCOUNT SUCCESS', 'SHARED PLATFORM CONTRACTS'].map((domain) => <span key={domain}>{domain}</span>)}
        </div>
      </PageHero>

      <section className="section section-light solution-explorer-section">
        <div className="site-container">
          <SectionTitle
            title="Choose the operational loop to evaluate."
            copy="Each path connects authorized sources, a role-relevant KPI or projection, human review, and outcome evidence. The source systems remain authoritative."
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
              <ContactLink className="button button-primary" href={assessmentHref}>{active.cta}</ContactLink>
            </article>
          </div>
        </div>
      </section>

      <section className="section evaluation-packages-section">
        <div className="site-container">
          <SectionTitle
            title="Four focused evaluations. One reusable operating model."
            copy="Choose the starting situation closest to your own. Scope, source owners, KPI definitions, delivery surface, acceptance evidence, and the commercial decision are agreed before activation."
          />
          <div className="evaluation-package-list">
            {evaluationPackages.map((evaluation) => (
              <article key={evaluation.name}>
                <span className="mono-label">{evaluation.role === 'account-success' ? 'ACCOUNT SUCCESS' : 'TECHNICAL ACCOUNT SUCCESS'}</span>
                <h3>{evaluation.name}</h3>
                <div>
                  <h4>Starting situation</h4>
                  <p>{evaluation.start}</p>
                </div>
                <div>
                  <h4>Evaluation deliverable</h4>
                  <p>{evaluation.deliverable}</p>
                </div>
              </article>
            ))}
          </div>
        </div>
      </section>

      <section className="section projection-section">
        <div className="site-container">
          <SectionTitle
            title="Different views. The same operational depth."
            copy="Every projection can bring together the working primitives the role needs instead of reducing the experience to a dashboard and a chat box. Additional domains follow evidence, not a simultaneous launch promise."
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
        title="Evaluate one decision before expanding the system."
        copy="Bring the account review, renewal, escalation, or handoff that needs a reliable operational thread. We’ll define the sources, KPI contract, surface, and acceptance evidence with you."
        href={assessmentHref}
        actionLabel="Request a focused evaluation"
      />
    </>
  )
}
