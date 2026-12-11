import { useEffect, useRef, useState } from 'react'
import { ArrowRight, Check, FileText, Mail, MessageSquare, Sparkles } from 'lucide-react'
import { workflowSteps } from '../data/content'
import { BrandMark } from './Brand'
import { PreviewNote } from './Marketing'

const previewNavigation = ['Overview', 'Integrations', 'Context & Memory', 'Agentic Home', 'Approvals']

export function PlatformPreview() {
  return (
    <figure className="product-frame platform-preview" aria-label="Illustrative Spine Platform operational overview">
      <div className="product-frame-chrome">
        <span className="chrome-dots" aria-hidden="true"><i /><i /><i /></span>
        <span className="chrome-address">platform.spineworkspace.com</span>
        <PreviewNote />
      </div>
      <div className="preview-appbar">
        <div className="preview-product-name"><BrandMark /> <span>Spine Platform</span></div>
        <span className="preview-workspace">OPERATIONS / PRODUCTION</span>
        <span className="preview-access">One Access</span>
      </div>
      <div className="preview-layout">
        <aside className="preview-sidebar" aria-label="Preview navigation">
          <p>PLATFORM</p>
          {previewNavigation.map((item, index) => (
            <div className={index === 0 ? 'is-current' : ''} key={item}>
              <span className="preview-nav-dot" />{item}
            </div>
          ))}
          <p>WORKSPACE</p>
          <div><span className="preview-nav-dot" />Activity & Readiness</div>
          <div><span className="preview-nav-dot" />Observability</div>
        </aside>
        <div className="preview-main">
          <div className="preview-heading">
            <div><span className="preview-overline">OPERATIONAL OVERVIEW</span><h3>Today’s connected work</h3></div>
            <span className="preview-status"><i /> Context current</span>
          </div>
          <div className="preview-state-row">
            <div><span>Connections</span><strong>Verified separately</strong></div>
            <div><span>Context</span><strong>Source-linked</strong></div>
            <div><span>Decisions</span><strong>Ready for review</strong></div>
          </div>
          <div className="preview-thread">
            <div className="preview-section-head"><span>Operational thread</span><span>CONTEXT</span></div>
            <div className="preview-work-row">
              <span className="work-symbol"><Mail size={15} /></span>
              <div><strong>Customer renewal</strong><p>Account record + email + meeting notes</p></div>
              <span className="work-time">CURRENT</span>
            </div>
            <div className="preview-work-row">
              <span className="work-symbol"><MessageSquare size={15} /></span>
              <div><strong>Support escalation</strong><p>Case history + product knowledge</p></div>
              <span className="work-time">LINKED</span>
            </div>
            <div className="preview-work-row">
              <span className="work-symbol"><FileText size={15} /></span>
              <div><strong>Revenue review</strong><p>Pipeline + decision evidence</p></div>
              <span className="work-time">SCOPED</span>
            </div>
          </div>
        </div>
        <aside className="preview-inspector">
          <span className="preview-overline">TWIN PROPOSAL</span>
          <div className="twin-glyph"><Sparkles size={20} /></div>
          <h3>Draft the customer follow-up</h3>
          <p>Prepared from the linked account record and latest conversation.</p>
          <div className="evidence-list">
            <span><Check size={13} /> CRM record</span>
            <span><Check size={13} /> Email thread</span>
            <span><Check size={13} /> Meeting notes</span>
          </div>
          <div className="proposal-state">AWAITING HUMAN REVIEW <ArrowRight size={13} /></div>
        </aside>
      </div>
      <figcaption className="preview-statusbar">
        <span>DECLARED · CONFIGURED</span><span>OBSERVED · EVIDENCE ATTACHED</span><span>EXECUTED · READBACK REQUIRED</span>
      </figcaption>
    </figure>
  )
}

const workbenchNavigation = ['Home', 'My Work', 'Inbox', 'Tasks', 'Communications', 'Personal']

export function WorkbenchPreview() {
  return (
    <figure className="product-frame workbench-preview" aria-label="Illustrative Human Workbench My Queue view">
      <div className="product-frame-chrome">
        <span className="chrome-dots" aria-hidden="true"><i /><i /><i /></span>
        <span className="chrome-address">account-success.spineworkspace.com</span>
        <PreviewNote />
      </div>
      <div className="preview-appbar">
        <div className="preview-product-name"><BrandMark /> <span>Human Workbench</span></div>
        <span className="preview-workspace">SEPARATE CLIENT · SHARED CONTRACTS</span>
        <span className="preview-access">My workspace</span>
      </div>
      <div className="preview-layout workbench-layout">
        <aside className="preview-sidebar" aria-label="Preview navigation">
          <p>MY WORKSPACE</p>
          {workbenchNavigation.map((item, index) => (
            <div className={index === 1 ? 'is-current' : ''} key={item}>
              <span className="preview-nav-dot" />{item}
            </div>
          ))}
          <p>CONTINUITY</p>
          <div><span className="preview-nav-dot" />Recent Work</div>
          <div><span className="preview-nav-dot" />Favorites</div>
        </aside>
        <div className="preview-main">
          <div className="preview-heading">
            <div><span className="preview-overline">MY QUEUE</span><h3>What needs your attention</h3></div>
            <span className="preview-status"><i /> Thread restored</span>
          </div>
          <div className="queue-list">
            <div className="queue-item is-priority">
              <span className="queue-index">NOW</span>
              <div><strong>Review the renewal follow-up</strong><p>Customer context and source evidence are attached.</p></div>
              <span className="queue-tag">DECISION</span>
            </div>
            <div className="queue-item">
              <span className="queue-index">NEXT</span>
              <div><strong>Prepare the account review</strong><p>Meeting notes, open tickets, and commitments linked.</p></div>
              <span className="queue-tag">TWIN DRAFT</span>
            </div>
            <div className="queue-item">
              <span className="queue-index">LATER</span>
              <div><strong>Resume the operations brief</strong><p>Continue from the saved working context.</p></div>
              <span className="queue-tag">CONTINUITY</span>
            </div>
          </div>
          <div className="workbench-context-strip">
            <span>ROLE</span><strong>Account Success</strong><span>VIEW</span><strong>Renewals</strong><span>MEMORY</span><strong>Private by default</strong>
          </div>
        </div>
        <aside className="preview-inspector workbench-twin">
          <span className="preview-overline">YOUR TWIN</span>
          <div className="twin-message">I found the decision and the two open commitments from the last account review.</div>
          <div className="twin-context"><span>CONTEXT BUNDLE</span><strong>Account review · current</strong></div>
          <div className="twin-context"><span>PROVENANCE</span><strong>3 source types attached</strong></div>
          <div className="proposal-state">DRAFT READY · NOTHING EXECUTED</div>
        </aside>
      </div>
      <figcaption className="preview-statusbar">
        <span>MY WORK · PRIORITIZED</span><span>CONTEXT · SCOPED</span><span>ACTION · EXPLICIT</span>
      </figcaption>
    </figure>
  )
}

export function ContinuityMap() {
  const [activeId, setActiveId] = useState('connect')
  const cardRefs = useRef<Record<string, HTMLDivElement | null>>({})

  useEffect(() => {
    const observer = new IntersectionObserver(
      (entries) => {
        const visible = entries
          .filter((entry) => entry.isIntersecting)
          .sort((a, b) => b.intersectionRatio - a.intersectionRatio)
        if (visible[0]?.target.getAttribute('data-step')) {
          setActiveId(visible[0].target.getAttribute('data-step') as string)
        }
      },
      { rootMargin: '-25% 0px -48% 0px', threshold: [0.1, 0.35, 0.6] },
    )
    Object.values(cardRefs.current).forEach((card) => card && observer.observe(card))
    return () => observer.disconnect()
  }, [])

  const chooseNode = (id: string) => {
    setActiveId(id)
    const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches
    cardRefs.current[id]?.scrollIntoView({ behavior: reduceMotion ? 'auto' : 'smooth', block: 'center' })
  }

  return (
    <div className="continuity-layout">
      <div className="continuity-map-wrap">
        <div className="continuity-map" aria-label="Choose a stage in the operational workflow">
          <svg viewBox="0 0 500 460" preserveAspectRatio="none" aria-hidden="true">
            {workflowSteps.map((step) => {
              const x = (Number.parseFloat(step.position.left) / 100) * 500
              const y = (Number.parseFloat(step.position.top) / 100) * 460
              return (
                <line
                  key={step.id}
                  x1="250"
                  y1="230"
                  x2={x}
                  y2={y}
                  className={activeId === step.id ? 'is-active' : ''}
                />
              )
            })}
            <circle cx="250" cy="230" r="126" className="map-orbit" />
          </svg>
          <div className="map-core" aria-live="polite">
            <BrandMark />
            <span>SHARED</span>
            <strong>{workflowSteps.find((step) => step.id === activeId)?.label}</strong>
          </div>
          {workflowSteps.map((step) => (
            <button
              key={step.id}
              type="button"
              className={`continuity-node${activeId === step.id ? ' is-active' : ''}`}
              style={{ left: step.position.left, top: step.position.top }}
              aria-pressed={activeId === step.id}
              onClick={() => chooseNode(step.id)}
              onFocus={() => setActiveId(step.id)}
              onMouseEnter={() => setActiveId(step.id)}
            >
              <span className="continuity-node-inner"><i />{step.label}</span>
            </button>
          ))}
        </div>
        <p className="map-instruction">Select a node or move through the workflow.</p>
      </div>
      <div className="continuity-cards">
        {workflowSteps.map((step) => (
          <div
            key={step.id}
            data-step={step.id}
            ref={(node) => { cardRefs.current[step.id] = node }}
            className={`continuity-card${activeId === step.id ? ' is-active' : ''}`}
          >
            <button type="button" onClick={() => setActiveId(step.id)} aria-pressed={activeId === step.id}>
              <span className="mono-label">{step.label}</span>
              <h3>{step.title}</h3>
              <p>{step.description}</p>
              <p className="continuity-detail">{step.detail}</p>
              <span className="capability-list">
                {step.capabilities.map((capability) => <span key={capability}>{capability}</span>)}
              </span>
            </button>
          </div>
        ))}
      </div>
    </div>
  )
}

export function EvidenceStates() {
  const states = [
    { label: 'Declared', title: 'What you configured', copy: 'The intended contract, policy, route, or deployment target.' },
    { label: 'Observed', title: 'What the platform can see', copy: 'A current observation with a source and an observation time.' },
    { label: 'Executed', title: 'What has a receipt', copy: 'The executed plan, its correlation, and the independent outcome.' },
  ]
  return (
    <div className="evidence-states">
      {states.map((state, index) => (
        <div className="evidence-state" key={state.label}>
          <span className={`evidence-marker marker-${index + 1}`}><i /></span>
          <p className="mono-label">{state.label}</p>
          <h3>{state.title}</h3>
          <p>{state.copy}</p>
        </div>
      ))}
    </div>
  )
}
