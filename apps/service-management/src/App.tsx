import { useState, type FormEvent } from 'react'
import { CheckCircle2, KeyRound, ShieldCheck, X } from 'lucide-react'
import { FlowContextProvider } from './flow/context'
import { ServiceManagementPage } from './flow/ServiceManagementPage'
import { Button, Field, Mark, Modal } from './flow/ui'
import { clearSessionToken, saveSessionToken } from './providers/auth'
import type { RuntimeProfile } from '../contracts/auth'
import './App.css'

function SessionDialog({ onClose }: { onClose: () => void }) {
  const [token, setToken] = useState('')
  const submit = (event: FormEvent) => {
    event.preventDefault()
    if (token.trim()) saveSessionToken(token.trim())
    onClose()
    window.location.reload()
  }
  return <Modal title="Connect an authorized principal" description="The token is used only as the Authorization bearer for this browser session. It is cleared when the tab closes." onClose={onClose} drawer>
    <form className="form-stack" onSubmit={submit}>
      <Field label="One Auth JWT" hint="Use a valid spine-runtime token with tenant, workspace, and profile claims">
        <input type="password" autoComplete="off" value={token} onChange={event => setToken(event.target.value)} placeholder="Paste a valid JWT" />
      </Field>
      <Button variant="primary" type="submit"><KeyRound size={14} />Use for this session</Button>
      <Button type="button" onClick={() => { clearSessionToken(); onClose(); window.location.reload() }}>Clear current session</Button>
    </form>
  </Modal>
}

export default function App() {
  const [profile, setProfile] = useState<RuntimeProfile>('development')
  const [toast, setToast] = useState('')
  const [sessionOpen, setSessionOpen] = useState(false)
  const notify = (message: string) => {
    setToast(message)
    window.setTimeout(() => setToast(''), 3600)
  }
  return <FlowContextProvider value={{ notify, profile, setProfile }}>
    <div className="flow-app">
      <header className="standalone-topbar">
        <div className="standalone-brand"><Mark /><span className="standalone-brand-divider" /><div><strong>Service Management</strong><small>Standalone operations console</small></div></div>
        <div className="standalone-topbar-actions">
          <select aria-label="Runtime profile" value={profile} onChange={event => setProfile(event.target.value as RuntimeProfile)}><option value="development">Development</option><option value="customer_zero">Customer Zero</option><option value="external">External</option></select>
          <Button size="sm" onClick={() => setSessionOpen(true)}><ShieldCheck size={13} />Connect principal</Button>
        </div>
      </header>
      <main id="flow-main"><ServiceManagementPage /></main>
      {sessionOpen && <SessionDialog onClose={() => setSessionOpen(false)} />}
      {toast && <div className="flow-toast" role="status"><CheckCircle2 size={17} /><span>{toast}</span><button onClick={() => setToast('')} aria-label="Dismiss notification"><X size={15} /></button></div>}
    </div>
  </FlowContextProvider>
}
