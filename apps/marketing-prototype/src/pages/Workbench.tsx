import { ArrowRight } from 'lucide-react'
import { Link } from 'react-router'
import { FinalCta, PageHero, SectionTitle, TextLink } from '../components/Marketing'
import { WorkbenchPreview } from '../components/ProductVisuals'
import { workbenchSurfaces } from '../data/content'

const workday = [
  { label: 'START', title: 'Open the thread, not twelve tabs.', copy: 'Home restores recent work, current priorities, commitments, and the operational context around them.' },
  { label: 'PREPARE', title: 'Let Twin assemble the brief.', copy: 'Relevant records, conversations, documents, and knowledge arrive as a scoped context bundle with provenance.' },
  { label: 'DECIDE', title: 'Review the work before it acts.', copy: 'Drafts and consequential proposals stay visible. The person sees the evidence and makes the decision.' },
  { label: 'RESUME', title: 'Leave and return without losing the plot.', copy: 'Continuity checkpoints and Recent Work bring the thread back, including what Twin prepared and what happened next.' },
]

export default function Workbench() {
  return (
    <>
      <PageHero
        label="HUMAN WORKBENCH · SEPARATE APPLICATION"
        title="Your work, without the tab archaeology."
        intro="A human working surface for daily execution, communication, knowledge, and role-specific operations—connected to the Platform without being trapped inside its console."
      >
        <WorkbenchPreview />
      </PageHero>

      <section className="section section-light">
        <div className="site-container workbench-intro-grid">
          <div>
            <p className="mono-label">YOUR WORKBENCH STAYS YOURS</p>
            <h2>One place to resume. Not another place to reconstruct.</h2>
          </div>
          <div>
            <p>The Workbench begins with the person: their work, queue, conversations, knowledge, and continuity. Domain views add the operational depth their role requires.</p>
            <p>The Platform remains a separate destination. The application switcher shows only registered clients the current workspace entitles you to use.</p>
            <p>Workbench is one consumption surface, not a mandatory migration. Your own frontend can use the same governed operational objects, KPI contracts, and evidence.</p>
          </div>
        </div>
        <div className="site-container workbench-surface-list">
          {workbenchSurfaces.map((surface) => (
            <article key={surface.name}>
              <h3>{surface.name}</h3>
              <p>{surface.description}</p>
            </article>
          ))}
        </div>
      </section>

      <section className="section workday-section">
        <div className="site-container">
          <SectionTitle
            title="A workday with a continuous thread."
            copy="Twin supports the work without taking the work away from the person. Context and evidence travel across each handoff."
          />
          <div className="workday-line">
            {workday.map((moment) => (
              <article key={moment.label}>
                <span className="mono-label">{moment.label}</span>
                <h3>{moment.title}</h3>
                <p>{moment.copy}</p>
              </article>
            ))}
          </div>
        </div>
      </section>

      <section className="section projection-section">
        <div className="site-container projection-grid">
          <div>
            <p className="mono-label">ROLE × DEPARTMENT × INDUSTRY</p>
            <h2>Shaped around the job, not a generic dashboard.</h2>
          </div>
          <div className="projection-detail">
            <p>Each operational projection combines the views, canvas, skills, agents, workflows, pipelines, Twin capabilities, and business objects needed to perform the work.</p>
            <div className="projection-tags">
              {['Views', 'Canvas', 'Skills', 'Agents', 'Workflows', 'Twin', 'Operational objects'].map((item) => <span key={item}>{item}</span>)}
            </div>
            <TextLink to="/solutions">Find your operational view</TextLink>
          </div>
        </div>
      </section>

      <section className="section section-light workbench-boundary">
        <div className="site-container">
          <p className="mono-label">A DELIBERATE BOUNDARY</p>
          <h2>Platform for the operating model.<br />Workbench for the human day.</h2>
          <p>Separate applications. Shared contracts. Entitlement-aware switching. No hidden authority passed between them.</p>
          <Link className="button button-primary" to="/platform">Explore the Platform <ArrowRight size={17} /></Link>
        </div>
      </section>

      <FinalCta
        title="Design the workbench around your actual day."
        copy="Bring the queues, conversations, records, and decisions your team moves through. We’ll map the operational projection with you."
      />
    </>
  )
}
