import { ArrowLeft } from 'lucide-react'
import { Link } from 'react-router'

export default function NotFound() {
  return (
    <section className="not-found">
      <div className="site-container">
        <p className="mono-label">404 · THREAD NOT FOUND</p>
        <h1>This operational thread ends here.</h1>
        <p>The page you requested is not part of this site. Return to the connected workspace story.</p>
        <Link className="button button-light" to="/"><ArrowLeft size={17} /> Return home</Link>
      </div>
    </section>
  )
}
