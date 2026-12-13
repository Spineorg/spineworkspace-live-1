import { useEffect, useMemo, useState } from 'react'
import { marked } from 'marked'
import generated from './generated/docs.json'

type Doc = { id: string; section: string; title: string; body: string }
const documents = generated.documents as Doc[]

function fromHash(): string {
  const match = window.location.hash.match(/doc=([^&]+)/)
  const id = match ? decodeURIComponent(match[1]) : ''
  return documents.some(document => document.id === id) ? id : documents[0].id
}

export function App() {
  const [activeId, setActiveId] = useState(fromHash)

  useEffect(() => {
    const onHash = () => setActiveId(fromHash())
    window.addEventListener('hashchange', onHash)
    return () => window.removeEventListener('hashchange', onHash)
  }, [])

  const active = documents.find(document => document.id === activeId) ?? documents[0]
  const sections = useMemo(() => {
    const grouped = new Map<string, Doc[]>()
    for (const document of documents) grouped.set(document.section, [...(grouped.get(document.section) ?? []), document])
    return [...grouped.entries()]
  }, [])
  const html = useMemo(() => marked.parse(active.body, { async: false }) as string, [active])

  return (
    <div className="layout">
      <header className="topbar">
        <a className="brand" href="#doc=repository-readme">Spine <span>Docs</span></a>
        <span className="meta">Repository-grounded · generated from canonical markdown</span>
      </header>
      <aside className="sidebar">
        {sections.map(([section, docs]) => (
          <div key={section} className="nav-group">
            <p className="nav-title">{section}</p>
            <ul>
              {docs.map(document => (
                <li key={document.id}>
                  <a className={document.id === active.id ? 'active' : ''} href={`#doc=${encodeURIComponent(document.id)}`}>
                    {document.title}
                  </a>
                </li>
              ))}
            </ul>
          </div>
        ))}
      </aside>
      <main className="content">
        <article className="markdown" dangerouslySetInnerHTML={{ __html: html }} />
        <footer>Generated from the repository at build time. Decisions are declared, not live deployment evidence.</footer>
      </main>
    </div>
  )
}
