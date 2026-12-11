import { useEffect, useMemo, useRef, useState } from 'react'
import {
  ArrowLeft,
  ArrowRight,
  BookOpen,
  Copy,
  Download,
} from 'lucide-react'
import { useFlow } from './context'
import { getModule } from './data'
import { Button, Notice, PageHeader, SearchField } from './ui'
import { copyText, downloadText } from './utils'
import { DOC_ARTICLES } from './developer-content'

/* ------------------------------------------------------------------ */
/*  Documentation Page                                                 */
/* ------------------------------------------------------------------ */

export function DocumentationPage() {
  const { navigate, notify } = useFlow()
  const [query, setQuery] = useState('')

  // Parse doc ID from hash query string: #/platform/documentation?doc=<id>
  // Normalize invalid IDs to the first article
  const docId = useMemo(() => {
    const hash = window.location.hash
    const match = hash.match(/[?&]doc=([^&]+)/)
    const id = match ? decodeURIComponent(match[1]) : DOC_ARTICLES[0].id
    return DOC_ARTICLES.some(a => a.id === id) ? id : DOC_ARTICLES[0].id
  }, [])

  const [activeId, setActiveId] = useState(docId)

  // Keep activeId in sync if the hash changes; normalize invalid IDs
  useEffect(() => {
    const onHash = () => {
      const hash = window.location.hash
      const match = hash.match(/[?&]doc=([^&]+)/)
      if (match) {
        const id = decodeURIComponent(match[1])
        setActiveId(DOC_ARTICLES.some(a => a.id === id) ? id : DOC_ARTICLES[0].id)
      }
    }
    window.addEventListener('hashchange', onHash)
    return () => window.removeEventListener('hashchange', onHash)
  }, [])

  const activeArticle = DOC_ARTICLES.find(a => a.id === activeId) || DOC_ARTICLES[0]
  const activeIndex = DOC_ARTICLES.findIndex(a => a.id === activeArticle.id)
  const prevArticle = DOC_ARTICLES[activeIndex - 1]
  const nextArticle = DOC_ARTICLES[activeIndex + 1]

  const categories = useMemo(
    () => [...new Set(DOC_ARTICLES.map(a => a.category))],
    []
  )

  const searchResults = useMemo(() => {
    if (!query.trim()) return []
    const q = query.toLowerCase()
    return DOC_ARTICLES.filter(
      a =>
        a.title.toLowerCase().includes(q) ||
        a.meta.toLowerCase().includes(q) ||
        a.sections.some(
          s => s.heading.toLowerCase().includes(q) || s.body.toLowerCase().includes(q)
        )
    )
  }, [query])

  const selectArticle = (id: string) => {
    setActiveId(id)
    setQuery('')
    // Update hash query param without full navigation
    const base = window.location.hash.split('?')[0]
    window.location.hash = `${base}?doc=${encodeURIComponent(id)}`
    window.scrollTo({ top: 0, behavior: 'instant' })
  }

  const handleCopyLink = async () => {
    const url = `${window.location.origin}${window.location.pathname}#/platform/documentation?doc=${encodeURIComponent(activeArticle.id)}`
    const ok = await copyText(url)
    notify(ok ? 'Page link copied' : 'Copy failed')
  }

  const handleDownloadMarkdown = () => {
    const md = articleToMarkdown(activeArticle)
    downloadText(`${activeArticle.id}.md`, md, 'text/markdown')
    notify('Markdown downloaded')
  }

  return (
    <div className="flow-page docs-page">
      <PageHeader
        eyebrow="Platform Documentation"
        title="Documentation"
        description="Searchable customer documentation for the Spine Platform."
        actions={
          <>
            <Button onClick={handleCopyLink} aria-label="Copy page link">
              <Copy size={14} /> Copy Link
            </Button>
            <Button onClick={handleDownloadMarkdown} aria-label="Download as markdown">
              <Download size={14} /> Download Markdown
            </Button>
          </>
        }
      />

      <Notice>
        Documentation covers published capabilities and stable contracts.
        Preview features are marked explicitly.
      </Notice>

      <div className="docs-layout">
        {/* Mobile nav + search */}
        <div className="docs-mobile-nav">
          <div className="docs-mobile-search">
            <SearchField
              value={query}
              onChange={setQuery}
              placeholder="Search documentation…"
            />
          </div>
          {query.trim() ? (
            <div className="docs-mobile-results">
              {searchResults.length === 0 && (
                <div className="inline-empty">No articles match "{query}".</div>
              )}
              {searchResults.map(a => (
                <button
                  key={a.id}
                  className={a.id === activeArticle.id ? 'active' : ''}
                  onClick={() => selectArticle(a.id)}
                >
                  <span>{a.title}</span>
                  <small>{a.meta}</small>
                </button>
              ))}
            </div>
          ) : (
            <label>
              <BookOpen size={14} />
              <select
                value={activeArticle.id}
                onChange={e => selectArticle(e.target.value)}
                aria-label="Select article"
              >
                {DOC_ARTICLES.map(a => (
                  <option key={a.id} value={a.id}>
                    {a.title}
                  </option>
                ))}
              </select>
            </label>
          )}
        </div>

        {/* Left sidebar navigation */}
        <nav className="docs-sidebar" aria-label="Documentation sections">
          <div className="docs-search">
            <SearchField
              value={query}
              onChange={setQuery}
              placeholder="Search documentation…"
            />
          </div>

          {query.trim() ? (
            <div className="docs-search-results">
              {searchResults.length === 0 && (
                <div className="inline-empty">
                  No articles match "{query}".
                </div>
              )}
              {searchResults.map(a => (
                <button
                  key={a.id}
                  className={a.id === activeArticle.id ? 'active' : ''}
                  onClick={() => selectArticle(a.id)}
                >
                  <span>{a.title}</span>
                  <small>{a.meta}</small>
                </button>
              ))}
            </div>
          ) : (
            <div className="docs-nav-groups">
              {categories.map(cat => (
                <div key={cat} className="docs-nav-group">
                  <span className="docs-nav-group-title">{cat}</span>
                  <div>
                    {DOC_ARTICLES.filter(a => a.category === cat).map(a => (
                      <button
                        key={a.id}
                        className={a.id === activeArticle.id ? 'active' : ''}
                        onClick={() => selectArticle(a.id)}
                      >
                        {a.title}
                      </button>
                    ))}
                  </div>
                </div>
              ))}
            </div>
          )}
        </nav>

        {/* Main article */}
        <article className="docs-article" key={activeArticle.id}>
          <header className="docs-article-header">
            <span className="docs-article-category">{activeArticle.category}</span>
            <h1>{activeArticle.title}</h1>
            <p>{activeArticle.meta}</p>
          </header>

          <div className="docs-article-body">
            {activeArticle.sections.map(section => (
              <DocSection
                key={section.id}
                section={section}
                onCopy={async (text, label) => {
                  const ok = await copyText(text)
                  notify(ok ? `${label} copied` : 'Copy failed')
                }}
              />
            ))}
          </div>

          {/* Related modules */}
          {activeArticle.relatedModules.length > 0 && (
            <div className="docs-related">
              <span className="docs-related-label">Related modules</span>
              <div className="docs-related-list">
                {activeArticle.relatedModules.map(id => {
                  const mod = getModule(id)
                  return (
                    <button
                      key={id}
                      className="docs-related-btn"
                      onClick={() => navigate(id)}
                    >
                      <span>{mod.label}</span>
                      <ArrowRight size={12} />
                    </button>
                  )
                })}
              </div>
            </div>
          )}

          {/* Prev / Next */}
          <div className="docs-prev-next">
            {prevArticle ? (
              <button
                className="docs-prev"
                onClick={() => selectArticle(prevArticle.id)}
              >
                <ArrowLeft size={14} />
                <span>
                  <small>Previous</small>
                  <strong>{prevArticle.title}</strong>
                </span>
              </button>
            ) : (
              <span />
            )}
            {nextArticle ? (
              <button
                className="docs-next"
                onClick={() => selectArticle(nextArticle.id)}
              >
                <span>
                  <small>Next</small>
                  <strong>{nextArticle.title}</strong>
                </span>
                <ArrowRight size={14} />
              </button>
            ) : (
              <span />
            )}
          </div>
        </article>
      </div>
    </div>
  )
}

/* ------------------------------------------------------------------ */
/*  Doc Section                                                        */
/* ------------------------------------------------------------------ */

function DocSection({
  section,
  onCopy,
}: {
  section: { heading: string; id: string; body: string }
  onCopy: (text: string, label: string) => void
}) {
  const ref = useRef<HTMLElement>(null)

  // Auto-detect code blocks in body and render them with copy buttons
  const parts = useMemo(() => {
    const result: { type: 'text' | 'code'; value: string; lang?: string }[] = []
    const codeBlockRegex = /```(\w+)?\n([\s\S]*?)```/g
    let lastIndex = 0
    let match
    while ((match = codeBlockRegex.exec(section.body)) !== null) {
      if (match.index > lastIndex) {
        result.push({ type: 'text', value: section.body.slice(lastIndex, match.index) })
      }
      result.push({ type: 'code', value: match[2].trimEnd(), lang: match[1] || 'text' })
      lastIndex = match.index + match[0].length
    }
    if (lastIndex < section.body.length) {
      result.push({ type: 'text', value: section.body.slice(lastIndex) })
    }
    if (result.length === 0) {
      result.push({ type: 'text', value: section.body })
    }
    return result
  }, [section.body])

  return (
    <section className="docs-section" ref={ref} id={section.id}>
      <h2 className="docs-section-heading">
        <button
          className="docs-section-anchor"
          onClick={(e) => {
            e.preventDefault()
            ref.current?.scrollIntoView({ behavior: 'smooth', block: 'start' })
          }}
          aria-label={`Section: ${section.heading}`}
        >
          {section.heading}
        </button>
      </h2>
      <div className="docs-section-body">
        {parts.map((part, i) =>
          part.type === 'code' ? (
            <div className="docs-code-block" key={i}>
              <div className="docs-code-header">
                <span>{part.lang}</span>
                <button
                  onClick={() => onCopy(part.value, 'Code')}
                  aria-label="Copy code"
                >
                  <Copy size={12} />
                </button>
              </div>
              <pre>
                <code>{part.value}</code>
              </pre>
            </div>
          ) : (
            <p key={i}>{part.value}</p>
          )
        )}
      </div>
    </section>
  )
}

/* ------------------------------------------------------------------ */
/*  Markdown export                                                    */
/* ------------------------------------------------------------------ */

function articleToMarkdown(article: (typeof DOC_ARTICLES)[number]): string {
  let md = `# ${article.title}\n\n`
  md += `> ${article.meta}\n\n`
  md += `**Category:** ${article.category}\n\n`
  for (const s of article.sections) {
    md += `## ${s.heading}\n\n${s.body}\n\n`
  }
  if (article.relatedModules.length) {
    md += `## Related modules\n\n`
    for (const id of article.relatedModules) {
      const mod = getModule(id)
      md += `- ${mod.label}\n`
    }
    md += `\n`
  }
  return md
}
