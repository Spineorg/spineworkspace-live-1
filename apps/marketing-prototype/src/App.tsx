import { Route, Routes } from 'react-router'
import SiteShell from './components/SiteShell'
import Company from './pages/Company'
import Dashboard from './pages/Dashboard'
import Home from './pages/Home'
import NotFound from './pages/NotFound'
import Platform from './pages/Platform'
import Services from './pages/Services'
import Solutions from './pages/Solutions'
import Workbench from './pages/Workbench'

export default function App() {
  return (
    <SiteShell>
      <Routes>
        <Route path="/" element={<Home />} />
        <Route path="/platform" element={<Platform />} />
        <Route path="/services" element={<Services />} />
        <Route path="/workbench" element={<Workbench />} />
        <Route path="/solutions" element={<Solutions />} />
        <Route path="/company" element={<Company />} />
        <Route path="/dashboard/*" element={<Dashboard />} />
        <Route path="*" element={<NotFound />} />
      </Routes>
    </SiteShell>
  )
}
