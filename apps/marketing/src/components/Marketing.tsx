import type { ReactNode } from 'react'
import { ArrowRight, ArrowUpRight } from 'lucide-react'
import { Link } from 'react-router'
import { contactHref } from '../data/content'

export function PageHero({
  label,
  title,
  intro,
  children,
}: {
  label: string
  title: string
  intro: string
  children?: ReactNode
}) {
  return (
    <section className="page-hero">
      <div className="site-container page-hero-grid">
        <div className="page-hero-copy">
          <p className="mono-label">{label}</p>
          <h1>{title}</h1>
        </div>
        <p className="page-hero-intro">{intro}</p>
        {children && <div className="page-hero-visual">{children}</div>}
      </div>
    </section>
  )
}

export function TextLink({ to, children }: { to: string; children: ReactNode }) {
  return (
    <Link className="text-link" to={to}>
      {children} <ArrowRight size={17} strokeWidth={1.8} aria-hidden="true" />
    </Link>
  )
}

export function ContactLink({ children, className = '' }: { children: ReactNode; className?: string }) {
  return (
    <a className={className} href={contactHref}>
      {children} <ArrowUpRight size={17} strokeWidth={1.8} aria-hidden="true" />
    </a>
  )
}

export function FinalCta({
  title = 'Bring one operational thread. We’ll map it with you.',
  copy = 'Show us where context breaks between your tools, your team, and your AI. We’ll show you how SpineWorkspace would carry it through.',
}: {
  title?: string
  copy?: string
}) {
  return (
    <section className="final-cta">
      <div className="site-container final-cta-grid">
        <h2>{title}</h2>
        <div>
          <p>{copy}</p>
          <ContactLink className="button button-light">Book a working session</ContactLink>
        </div>
      </div>
    </section>
  )
}

export function PreviewNote({ dark = false }: { dark?: boolean }) {
  return <p className={`preview-note${dark ? ' is-dark' : ''}`}>PRODUCT PREVIEW · ILLUSTRATIVE DATA</p>
}

export function SectionTitle({ title, copy }: { title: string; copy?: string }) {
  return (
    <div className="section-title">
      <h2>{title}</h2>
      {copy && <p>{copy}</p>}
    </div>
  )
}
