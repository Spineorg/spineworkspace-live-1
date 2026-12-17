import { useEffect, useRef, useState, type ReactNode } from 'react'
import { ArrowUp, ArrowUpRight, Menu, Monitor, Moon, Sun, X } from 'lucide-react'
import { Link, NavLink, useLocation } from 'react-router'
import Brand from './Brand'
import { getProductAppHref } from '../data/app-entry-links'
import { contactHref, navigation } from '../data/content'

const appearanceOptions = [
  { value: 'system', label: 'System', icon: Monitor },
  { value: 'light', label: 'Light', icon: Sun },
  { value: 'dark', label: 'Dark', icon: Moon },
] as const

type Appearance = (typeof appearanceOptions)[number]['value']

function getInitialAppearance(): Appearance {
  try {
    const saved = window.localStorage.getItem('spineworkspace-appearance')
    if (appearanceOptions.some((option) => option.value === saved)) return saved as Appearance
  } catch {
    // Storage can be unavailable in privacy-restricted browsers.
  }
  return 'system'
}

function useAppearance() {
  const [preference, setPreference] = useState<Appearance>(getInitialAppearance)

  useEffect(() => {
    const media = window.matchMedia('(prefers-color-scheme: dark)')
    const applyAppearance = () => {
      const resolved = preference === 'system' ? (media.matches ? 'dark' : 'light') : preference
      document.documentElement.dataset.appearance = preference
      document.documentElement.dataset.theme = resolved
      document.documentElement.style.colorScheme = resolved
      document
        .querySelector('meta[name="theme-color"]')
        ?.setAttribute('content', resolved === 'dark' ? '#111522' : '#0F172A')
    }

    const onSystemChange = () => {
      if (preference === 'system') applyAppearance()
    }
    const onStorage = (event: StorageEvent) => {
      if (
        event.key === 'spineworkspace-appearance' &&
        appearanceOptions.some((option) => option.value === event.newValue)
      ) {
        setPreference(event.newValue as Appearance)
      }
    }

    applyAppearance()
    try {
      window.localStorage.setItem('spineworkspace-appearance', preference)
    } catch {
      // The selected appearance still works for this session.
    }
    media.addEventListener('change', onSystemChange)
    window.addEventListener('storage', onStorage)
    return () => {
      media.removeEventListener('change', onSystemChange)
      window.removeEventListener('storage', onStorage)
    }
  }, [preference])

  return { preference, setPreference }
}

function AppearanceControl({
  preference,
  onChange,
}: {
  preference: Appearance
  onChange: (value: Appearance) => void
}) {
  return (
    <div className="appearance-switch" role="group" aria-label="Appearance">
      {appearanceOptions.map((option) => {
        const Icon = option.icon
        return (
          <button
            key={option.value}
            type="button"
            className={preference === option.value ? 'is-active' : ''}
            aria-label={`${option.label} appearance`}
            aria-pressed={preference === option.value}
            title={`${option.label} appearance`}
            onClick={() => onChange(option.value)}
          >
            <Icon size={16} strokeWidth={1.8} aria-hidden="true" />
            <span>{option.label}</span>
          </button>
        )
      })}
    </div>
  )
}

const pageTitles: Record<string, string> = {
  '/': 'SpineWorkspace — Work moves. Context moves with it.',
  '/platform': 'Platform — SpineWorkspace',
  '/services': 'Platform Services — SpineWorkspace',
  '/workbench': 'Workspace — SpineWorkspace',
  '/solutions': 'Solutions — SpineWorkspace',
  '/company': 'Company — SpineWorkspace',
}

function ScrollAndTitle() {
  const { pathname } = useLocation()

  useEffect(() => {
    window.scrollTo({ top: 0, behavior: 'auto' })
    document.title = pageTitles[pathname] ?? 'SpineWorkspace'
  }, [pathname])

  return null
}

function Header() {
  const [open, setOpen] = useState(false)
  const { preference, setPreference } = useAppearance()
  const menuButton = useRef<HTMLButtonElement>(null)
  const firstMobileLink = useRef<HTMLAnchorElement>(null)
  const signInHref = import.meta.env.DEV
    ? getProductAppHref('workspace') ?? '#app-entry-heading'
    : 'https://auth.spineworkspace.com'

  useEffect(() => {
    if (!open) return
    firstMobileLink.current?.focus()
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setOpen(false)
        menuButton.current?.focus()
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [open])

  return (
    <header className="site-header">
      <div className="header-inner">
        <Brand onClick={() => setOpen(false)} />
        <nav className="desktop-nav" aria-label="Primary navigation">
          {navigation.map((item) => (
            <NavLink
              key={item.to}
              to={item.to}
              className={({ isActive }) => `nav-link${isActive ? ' is-active' : ''}`}
            >
              {item.label}
            </NavLink>
          ))}
        </nav>
        <div className="header-actions">
          <AppearanceControl preference={preference} onChange={setPreference} />
          <a className="header-contact" href={contactHref}>
            Talk to us
          </a>
          <a className="header-signin" href={signInHref}>
            Sign in <ArrowUpRight size={15} strokeWidth={1.8} aria-hidden="true" />
          </a>
        </div>
        <button
          ref={menuButton}
          className="menu-toggle"
          type="button"
          aria-label={open ? 'Close navigation menu' : 'Open navigation menu'}
          aria-expanded={open}
          aria-controls="mobile-navigation"
          onClick={() => setOpen((value) => !value)}
        >
          {open ? <X size={22} aria-hidden="true" /> : <Menu size={22} aria-hidden="true" />}
        </button>
      </div>
      <nav
        id="mobile-navigation"
        className={`mobile-nav${open ? ' is-open' : ''}`}
        aria-label="Mobile navigation"
        hidden={!open}
      >
        <div className="mobile-nav-inner">
          <div className="mobile-appearance">
            <span>Appearance</span>
            <AppearanceControl preference={preference} onChange={setPreference} />
          </div>
          {navigation.map((item, index) => (
            <NavLink
              ref={index === 0 ? firstMobileLink : undefined}
              key={item.to}
              to={item.to}
              className={({ isActive }) => `mobile-nav-link${isActive ? ' is-active' : ''}`}
              onClick={() => setOpen(false)}
            >
              <span>{item.label}</span>
              <ArrowUpRight size={19} aria-hidden="true" />
            </NavLink>
          ))}
          <div className="mobile-nav-actions">
            <a href={contactHref}>Talk to the product team</a>
            <a href={signInHref}>Sign in</a>
          </div>
        </div>
      </nav>
    </header>
  )
}

function Footer() {
  const platformHref = import.meta.env.DEV
    ? getProductAppHref('platform') ?? '#app-entry-heading'
    : 'https://platform.spineworkspace.com'
  const signInHref = import.meta.env.DEV
    ? getProductAppHref('workspace') ?? '#app-entry-heading'
    : 'https://auth.spineworkspace.com'

  return (
    <footer className="site-footer">
      <div className="footer-main site-container">
        <div className="footer-statement">
          <Brand />
          <p>Connected applications. Meaningful KPIs. Work that keeps moving.</p>
        </div>
        <div className="footer-column">
          <h2>Product</h2>
          <Link to="/platform">Platform</Link>
          <Link to="/services">Platform Services</Link>
          <Link to="/workbench">Workspace</Link>
          <Link to="/solutions">Solutions</Link>
        </div>
        <div className="footer-column">
          <h2>Access</h2>
          <a href={platformHref}>
            Platform Console <ArrowUpRight size={13} aria-hidden="true" />
          </a>
          <a href={signInHref}>
            One Access <ArrowUpRight size={13} aria-hidden="true" />
          </a>
          <a href={contactHref}>Contact</a>
        </div>
        <div className="footer-column">
          <h2>Company</h2>
          <Link to="/company">Our approach</Link>
          <a href="mailto:connect@integratewise.co">connect@integratewise.co</a>
        </div>
      </div>
      <div className="footer-bottom site-container">
        <p>© {new Date().getFullYear()} SpineWorkspace. Operational continuity, made visible.</p>
        <button
          type="button"
          onClick={() => window.scrollTo({ top: 0, behavior: 'smooth' })}
          aria-label="Back to top"
        >
          Back to top <ArrowUp size={15} aria-hidden="true" />
        </button>
      </div>
    </footer>
  )
}

export default function SiteShell({ children }: { children: ReactNode }) {
  const focusMain = () => {
    const main = document.getElementById('main-content')
    main?.focus()
    main?.scrollIntoView()
  }

  return (
    <>
      <ScrollAndTitle />
      <button className="skip-link" type="button" onClick={focusMain}>
        Skip to content
      </button>
      <Header />
      <main id="main-content" tabIndex={-1}>
        {children}
      </main>
      <Footer />
    </>
  )
}
