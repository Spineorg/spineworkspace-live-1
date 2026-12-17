import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import App from './App'
import { TRPCProvider } from './providers/trpc'
import './index.css'

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <TRPCProvider>
      <App />
    </TRPCProvider>
  </StrictMode>,
)

if ('serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    void navigator.serviceWorker.register('/sw.js')
  })
}
