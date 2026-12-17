import "@/lib/logger";
import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { BrowserRouter } from 'react-router'
import './index.css'
import { TRPCProvider } from "@/providers/trpc"
import { AuthProvider } from "@/providers/auth"
import App from './App.tsx'

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <BrowserRouter>
      <AuthProvider>
        <TRPCProvider>
          <App />
        </TRPCProvider>
      </AuthProvider>
    </BrowserRouter>
  </StrictMode>,
)

if ('serviceWorker' in navigator && import.meta.env.PROD) {
  window.addEventListener('load', () => {
    const appBaseUrl = new URL(import.meta.env.BASE_URL, window.location.origin)
    navigator.serviceWorker.register(new URL('sw.js', appBaseUrl), { scope: appBaseUrl.pathname }).catch(() => {
      // The application remains usable when service worker registration is unavailable.
    })
  })
}
