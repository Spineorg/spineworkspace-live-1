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

export function ContactLink({
  children,
  className = '',
  href = contactHref,
}: {
  children: ReactNode
  className?: string
  href?: string
}) {
  return (
    <a className={className} href={href}>
      {children} <ArrowUpRight size={17} strokeWidth={1.8} aria-hidden="true" />
    </a>
  )
}

export function FinalCta({
  title = 'Start with one KPI or operational decision.',
  copy = 'Bring the applications, source owners, and current baseline. We’ll map the authorized context, KPI contract, delivery surface, and evidence required for a focused evaluation.',
  href = contactHref,
  actionLabel = 'Book a working session',
}: {
  title?: string
  copy?: string
  href?: string
  actionLabel?: string
}) {
  return (
    <section className="final-cta">
      <div className="site-container final-cta-grid">
        <h2>{title}</h2>
        <div>
          <p>{copy}</p>
          <ContactLink className="button button-light" href={href}>{actionLabel}</ContactLink>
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
