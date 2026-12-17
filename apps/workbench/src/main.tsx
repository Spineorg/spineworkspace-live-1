import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import './index.css'
import App from './App'
import { AuthProvider } from './auth'

createRoot(document.getElementById('root')!).render(<StrictMode><AuthProvider><App /></AuthProvider></StrictMode>)

if ('serviceWorker' in navigator && import.meta.env.PROD) {
  window.addEventListener('load', () => {
    const appBaseUrl = new URL(import.meta.env.BASE_URL, window.location.origin)
    navigator.serviceWorker.register(new URL('sw.js', appBaseUrl), { scope: appBaseUrl.pathname }).catch(() => undefined)
  })
}
