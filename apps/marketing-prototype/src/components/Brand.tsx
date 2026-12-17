import { Link } from 'react-router'

type BrandProps = {
  className?: string
  onClick?: () => void
}

export function BrandMark({ className = '' }: { className?: string }) {
  return (
    <svg
      className={className}
      viewBox="0 0 36 36"
      fill="none"
      aria-hidden="true"
      shapeRendering="geometricPrecision"
    >
      <path d="M18 5v26M8 10h10M18 18h10M8 26h10" stroke="currentColor" strokeWidth="1.8" />
      <circle cx="18" cy="5" r="2.5" fill="currentColor" />
      <circle cx="8" cy="10" r="2.5" fill="currentColor" />
      <circle cx="28" cy="18" r="2.5" fill="currentColor" />
      <circle cx="8" cy="26" r="2.5" fill="currentColor" />
      <circle cx="18" cy="31" r="2.5" fill="currentColor" />
    </svg>
  )
}

export default function Brand({ className = '', onClick }: BrandProps) {
  return (
    <Link className={`brand ${className}`} to="/" aria-label="SpineWorkspace home" onClick={onClick}>
      <BrandMark className="brand-mark" />
      <span>SpineWorkspace</span>
    </Link>
  )
}
