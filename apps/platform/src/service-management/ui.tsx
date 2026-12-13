// Ported from the Console (apps/platform/src/flow/ui.tsx). Differences: no "sample" evidence state (panels
// default to "declared", because this app shows only declared, observed or executed evidence), and the dialog
// keeps focus where it is when its opener re-renders.
import { useEffect, useRef, type ButtonHTMLAttributes, type CSSProperties, type KeyboardEvent as ReactKeyboardEvent, type ReactNode } from "react";
import { Info, Search, X } from "lucide-react";

export type EvidenceState = "declared" | "observed" | "not_observed" | "executed" | "unavailable" | "required";

const evidenceLabels: Record<EvidenceState, string> = {
  declared: "Declared",
  observed: "Observed",
  not_observed: "Not observed",
  executed: "Executed",
  unavailable: "Unavailable",
  required: "Setup required",
};

export function Mark() {
  return <span className="brand-lockup"><span className="brand-mark" aria-hidden="true"><i /><i /><i /></span><span><strong>Spine</strong><small>Service Management</small></span></span>;
}
export function Button({ variant = "secondary", size = "md", className = "", children, type, ...props }: ButtonHTMLAttributes<HTMLButtonElement> & { variant?: "primary" | "secondary" | "ghost" | "danger"; size?: "sm" | "md" | "icon"; className?: string }) {
  return <button type={type ?? "button"} className={`f-button f-${variant} f-${size} ${className}`} {...props}>{children}</button>;
}
export function Evidence({ state = "declared", children }: { state?: EvidenceState; children?: ReactNode }) {
  return <span className={`f-evidence evidence-${state}`}>{children || evidenceLabels[state]}</span>;
}
export function PageHeader({ title, description, actions, style }: { title: string; description: string; actions?: ReactNode; style?: CSSProperties }) {
  return <header className="flow-page-header" style={style}><div><h1>{title}</h1><p>{description}</p></div>{actions && <div className="flow-page-actions">{actions}</div>}</header>;
}
export function Panel({ title, meta, state = "declared", actions, children, className = "" }: { title: string; meta?: string; state?: EvidenceState; actions?: ReactNode; children: ReactNode; className?: string }) {
  return <section className={`f-panel ${className}`}><header className="f-panel-header"><div><h2>{title}</h2>{meta && <p>{meta}</p>}</div><div className="panel-head-right"><Evidence state={state} />{actions}</div></header><div className="f-panel-body">{children}</div></section>;
}
export function Metric({ label, value, note, source }: { label: string; value: string; note: string; source: string }) {
  return <div className="f-metric"><span className="metric-label">{label}</span><strong>{value}</strong><span className="metric-note">{note}</span><small>{source}</small></div>;
}
export function DataTable({ headers, rows, onRow, rowLabel, rowAttributes }: { headers: string[]; rows: ReactNode[][]; onRow?: (index: number) => void; rowLabel?: (index: number) => string; rowAttributes?: (index: number) => Record<string, string> }) {
  const activate = (event: ReactKeyboardEvent<HTMLTableRowElement>, index: number) => {
    if (!onRow || event.target !== event.currentTarget || !["Enter", " "].includes(event.key)) return;
    event.preventDefault();
    onRow(index);
  };
  return <div className="table-scroll"><table className="f-table"><thead><tr>{headers.map((item) => <th key={item}>{item}</th>)}</tr></thead><tbody>{rows.map((row, index) => <tr key={index} {...rowAttributes?.(index)} className={onRow ? "clickable" : ""} tabIndex={onRow ? 0 : undefined} aria-label={onRow ? rowLabel?.(index) ?? `Inspect row ${index + 1}` : undefined} onKeyDown={(event) => activate(event, index)} onClick={() => onRow?.(index)}>{row.map((cell, cellIndex) => <td key={cellIndex}>{cell}</td>)}</tr>)}</tbody></table></div>;
}
export function Field({ label, children, hint }: { label: string; children: ReactNode; hint?: string }) {
  return <label className="f-field"><span>{label}</span>{children}{hint && <small>{hint}</small>}</label>;
}
export function SearchField({ value, onChange, placeholder }: { value: string; onChange: (value: string) => void; placeholder: string }) {
  return <label className="f-search"><Search size={15} aria-hidden="true" /><input value={value} onChange={(event) => onChange(event.target.value)} placeholder={placeholder} aria-label={placeholder} /></label>;
}
export function Tabs({ items, active, onChange, label = "Sections" }: { items: string[]; active: string; onChange: (item: string) => void; label?: string }) {
  const move = (event: ReactKeyboardEvent<HTMLButtonElement>, index: number) => {
    const keys = ["ArrowRight", "ArrowLeft", "Home", "End"];
    if (!keys.includes(event.key)) return;
    event.preventDefault();
    const next = event.key === "Home" ? 0 : event.key === "End" ? items.length - 1 : event.key === "ArrowRight" ? (index + 1) % items.length : (index - 1 + items.length) % items.length;
    onChange(items[next]);
    const buttons = event.currentTarget.parentElement?.querySelectorAll<HTMLButtonElement>("button");
    buttons?.[next]?.focus();
  };
  return <div className="f-tabs" role="tablist" aria-label={label}>{items.map((item, index) => <button type="button" key={item} role="tab" tabIndex={active === item ? 0 : -1} aria-selected={active === item} className={active === item ? "active" : ""} onKeyDown={(event) => move(event, index)} onClick={() => onChange(item)}>{item}</button>)}</div>;
}
export function Notice({ children, tone = "info", title }: { children: ReactNode; tone?: "info" | "warning" | "denied"; title?: string }) {
  return <div className={`f-notice notice-${tone}`}><Info size={17} aria-hidden="true" /><div>{title && <strong>{title}</strong>}<p>{children}</p></div></div>;
}
export function DefinitionList({ items }: { items: [string, ReactNode][] }) {
  return <dl className="f-definitions">{items.map(([label, value]) => <div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}</dl>;
}
export function Modal({ title, description, onClose, children, footer, drawer = false }: { title: string; description?: string; onClose: () => void; children: ReactNode; footer?: ReactNode; drawer?: boolean }) {
  const ref = useRef<HTMLDivElement>(null);
  // Hold the latest onClose so re-renders of the opener (typing in a field inside) don't reset focus.
  const close = useRef(onClose);
  useEffect(() => { close.current = onClose; });
  useEffect(() => {
    const previous = document.activeElement as HTMLElement | null;
    const focusable = () => Array.from(ref.current?.querySelectorAll<HTMLElement>("button,input,select,textarea,a[href],[tabindex]:not([tabindex=\"-1\"])") || []).filter((item) => !item.hasAttribute("disabled"));
    focusable()[0]?.focus();
    const handler = (event: KeyboardEvent) => {
      if (event.key === "Escape") close.current();
      if (event.key === "Tab") {
        const items = focusable(); if (!items.length) return;
        const first = items[0], last = items[items.length - 1];
        if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last.focus(); }
        else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first.focus(); }
      }
    };
    document.addEventListener("keydown", handler);
    document.body.style.overflow = "hidden";
    return () => { document.removeEventListener("keydown", handler); document.body.style.overflow = ""; previous?.focus(); };
  }, []);
  return <div className={`f-overlay ${drawer ? "drawer-overlay" : ""}`} onMouseDown={(event) => { if (event.target === event.currentTarget) onClose(); }}><div ref={ref} className={`f-modal ${drawer ? "f-drawer" : ""}`} role="dialog" aria-modal="true" aria-labelledby="modal-title"><header><div><h2 id="modal-title">{title}</h2>{description && <p>{description}</p>}</div><Button variant="ghost" size="icon" onClick={onClose} aria-label="Close"><X size={18} /></Button></header><div className="f-modal-body">{children}</div>{footer && <footer>{footer}</footer>}</div></div>;
}
