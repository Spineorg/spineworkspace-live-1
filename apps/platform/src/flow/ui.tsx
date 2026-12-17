import { useRef, type ButtonHTMLAttributes, type CSSProperties, type KeyboardEvent as ReactKeyboardEvent, type ReactNode } from 'react'
import * as Dialog from '@radix-ui/react-dialog'
import { ArrowRight, ChevronRight, Info, Search, X } from 'lucide-react'
import type { ServiceRead } from './context'

export function Mark({ compact = false }: { compact?: boolean }) {
  return <span className="brand-lockup"><span className="brand-mark" aria-hidden="true"><i /><i /><i /></span>{!compact && <span><strong>Spine</strong><small>InnovTech</small></span>}</span>
}
export function Button({ variant = 'secondary', size = 'md', className = '', children, type, ...props }: ButtonHTMLAttributes<HTMLButtonElement> & { variant?: 'primary' | 'secondary' | 'ghost' | 'danger'; size?: 'sm' | 'md' | 'icon'; className?: string }) {
  return <button type={type ?? 'button'} className={`f-button f-${variant} f-${size} ${className}`} {...props}>{children}</button>
}
export function Pill({ children }: { children: ReactNode }) {
  const text = String(children).toLowerCase()
  const tone = /denied|failed|missing|blocked|high|mismatch|unavailable|forbidden/.test(text) ? 'denied'
    : /\b(?:not|no|unverified|unobserved|inactive|incomplete|unhealthy|stale)\b/.test(text) ? 'empty'
    : /pending|required|awaiting|review|partial|freeze|not_configured|loading/.test(text) ? 'pending'
    : /declared|executed|sample|preview|registered/.test(text) ? 'info'
    : /\b(?:verified|healthy|reconciled|allowed|eligible|complete|observed|active|fresh)\b/.test(text) ? 'healthy' : 'empty'
  return <span className={`f-pill pill-${tone}`}><i aria-hidden="true" />{children}</span>
}
export function Evidence({ state = 'sample', children }: { state?: 'sample' | 'declared' | 'observed' | 'executed' | 'unavailable' | 'required'; children?: ReactNode }) {
  return <span className={`f-evidence evidence-${state}`}>{children || (state === 'sample' ? 'Sample data' : state === 'required' ? 'Contract required' : state)}</span>
}
export function PageHeader({ eyebrow, title, description, actions, style }: { eyebrow?: string; title: string; description: string; actions?: ReactNode; style?: CSSProperties }) {
  return <header className="flow-page-header" style={style}><div>{eyebrow && <span>{eyebrow}</span>}<h1>{title}</h1><p>{description}</p></div>{actions && <div className="flow-page-actions">{actions}</div>}</header>
}
export function Panel({ title, meta, state = 'sample', actions, children, className = '' }: { title: string; meta?: string; state?: 'sample' | 'declared' | 'observed' | 'executed' | 'unavailable' | 'required'; actions?: ReactNode; children: ReactNode; className?: string }) {
  return <section className={`f-panel ${className}`}><header className="f-panel-header"><div><h2>{title}</h2>{meta && <p>{meta}</p>}</div><div className="panel-head-right"><Evidence state={state} />{actions}</div></header><div className="f-panel-body">{children}</div></section>
}
export function Metric({ label, value, note, source, onClick }: { label: string; value: string; note: string; source: string; onClick?: () => void }) {
  const content = <><span className="metric-label">{label}</span><strong>{value}</strong><span className="metric-note">{note}</span><small>Current workspace · {source}</small></>
  return onClick ? <button className="f-metric metric-link" onClick={onClick}>{content}<ChevronRight size={14} /></button> : <div className="f-metric">{content}</div>
}
export function DataTable({ headers, rows, onRow, label = 'Data table' }: { headers: string[]; rows: ReactNode[][]; onRow?: (index: number) => void; label?: string }) {
  return <div className="table-scroll" role="region" aria-label={label} tabIndex={0}>
    <table className="f-table">
      <thead><tr>{headers.map(item => <th key={item} scope="col">{item}</th>)}</tr></thead>
      <tbody>{rows.map((row, index) => <tr key={index} className={onRow ? 'clickable' : ''} onClick={event => {
        if (event.target instanceof Element && event.target.closest('button, a, input, select, textarea')) return
        onRow?.(index)
      }}>{row.map((cell, cellIndex) => <td key={cellIndex}>
        {cellIndex === 0 && onRow
          ? <button type="button" className="table-row-trigger" onClick={() => onRow(index)}>{cell}<span className="sr-only"> — inspect</span></button>
          : cell}
      </td>)}</tr>)}</tbody>
    </table>
  </div>
}
export function Field({ label, children, hint }: { label: string; children: ReactNode; hint?: string }) {
  return <label className="f-field"><span>{label}</span>{children}{hint && <small>{hint}</small>}</label>
}
export function SearchField({ value, onChange, placeholder }: { value: string; onChange: (value: string) => void; placeholder: string }) {
  return <label className="f-search"><Search size={14} /><input value={value} onChange={event => onChange(event.target.value)} placeholder={placeholder} aria-label={placeholder} /></label>
}
export function Tabs({ items, active, onChange }: { items: string[]; active: string; onChange: (item: string) => void }) {
  const move = (event: ReactKeyboardEvent<HTMLButtonElement>, index: number) => {
    const keys = ['ArrowRight', 'ArrowLeft', 'Home', 'End']
    if (!keys.includes(event.key)) return
    event.preventDefault()
    const next = event.key === 'Home' ? 0 : event.key === 'End' ? items.length - 1 : event.key === 'ArrowRight' ? (index + 1) % items.length : (index - 1 + items.length) % items.length
    onChange(items[next])
    const buttons = event.currentTarget.parentElement?.querySelectorAll<HTMLButtonElement>('button')
    buttons?.[next]?.focus()
  }
  return <div className="f-tabs" role="tablist" aria-label="Page sections">{items.map((item, index) => <button type="button" key={item} role="tab" tabIndex={active === item ? 0 : -1} aria-selected={active === item} className={active === item ? 'active' : ''} onKeyDown={event => move(event, index)} onClick={() => onChange(item)}>{item}</button>)}</div>
}
export function Notice({ children, tone = 'info', title }: { children: ReactNode; tone?: 'info' | 'warning' | 'denied'; title?: string }) {
  return <div className={`f-notice notice-${tone}`}><Info size={16} /><div>{title && <strong>{title}</strong>}<p>{children}</p></div></div>
}
export function ServiceReadNotice({ read, source }: { read: ServiceRead; source: string }) {
  if (read.state === 'ready') return null
  if (read.state === 'loading') return <p className="inline-empty" role="status">Loading {source}…</p>
  return <Notice title={`${source}: ${read.state}`} tone={read.state === 'forbidden' ? 'denied' : 'warning'}>{read.reason}</Notice>
}
export function DefinitionList({ items }: { items: [string, ReactNode][] }) {
  return <dl className="f-definitions">{items.map(([label, value]) => <div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}</dl>
}
export function Modal({ title, description, onClose, children, footer, drawer = false }: { title: string; description?: string; onClose: () => void; children: ReactNode; footer?: ReactNode; drawer?: boolean | 'left' }) {
  const trigger = useRef(document.activeElement instanceof HTMLElement ? document.activeElement : null)
  return <Dialog.Root open onOpenChange={open => { if (!open) onClose() }}>
    <Dialog.Portal>
      <Dialog.Overlay className={`f-overlay ${drawer ? 'drawer-overlay' : ''} ${drawer === 'left' ? 'drawer-overlay-left' : ''}`}>
        <Dialog.Content className={`f-modal ${drawer ? 'f-drawer' : ''}`} onCloseAutoFocus={event => {
          event.preventDefault()
          trigger.current?.focus()
        }}>
          <header>
            <div><Dialog.Title>{title}</Dialog.Title><Dialog.Description className={description ? undefined : 'sr-only'}>{description ?? title}</Dialog.Description></div>
            <Dialog.Close asChild><Button variant="ghost" size="icon" aria-label={`Close ${title}`}><X size={17} /></Button></Dialog.Close>
          </header>
          <div className="f-modal-body">{children}</div>
          {footer && <footer>{footer}</footer>}
        </Dialog.Content>
      </Dialog.Overlay>
    </Dialog.Portal>
  </Dialog.Root>
}
export function TextLink({ children, onClick }: { children: ReactNode; onClick: () => void }) {
  return <button className="f-text-link" onClick={onClick}>{children}<ArrowRight size={13} /></button>
}
