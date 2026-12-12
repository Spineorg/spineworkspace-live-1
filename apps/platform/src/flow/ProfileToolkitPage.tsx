import { useEffect, useState } from 'react'
import { BookOpen, Building2, GitBranch, RefreshCw, ShieldCheck, UserRound } from 'lucide-react'
import { trpc } from '../providers/trpc'
import { useFlow } from './context'
import { moduleRows } from './OperatePages'
import { Button, DataTable, DefinitionList, Notice, PageHeader, Panel, Pill, Tabs } from './ui'

const sections = ['Books', 'Lifecycle hooks', 'Sync projections', 'Canonical records']

export function ProfileToolkitPage() {
  const { navigate } = useFlow()
  const [kind, setKind] = useState<'organization' | 'personal'>('organization')
  const [section, setSection] = useState('Books')
  const [selectedBook, setSelectedBook] = useState(0)
  const query = trpc.platform.profileToolkit.projection.useQuery(kind, { retry: false })

  useEffect(() => { setSelectedBook(0) }, [kind, query.dataUpdatedAt])
  const data = query.data
  const projection = data && 'books' in data ? data : null
  const book = projection?.books[selectedBook] ?? projection?.books[0]

  return <div className="flow-page">
    <PageHeader
      eyebrow="Context & Twin · Profile toolkit"
      title="Book of Records & Profile Toolkit"
      description="Inspect organization and personal memory through one revisioned, evidence-scoped projection. Private and shared memory remain separate, and nothing here writes canonical truth."
      actions={<div className="compact-segment" aria-label="Profile scope">
        <button className={kind === 'organization' ? 'active' : ''} onClick={() => setKind('organization')}><Building2 size={14} />Organization</button>
        <button className={kind === 'personal' ? 'active' : ''} onClick={() => setKind('personal')}><UserRound size={14} />Personal</button>
      </div>}
    />

    {query.isLoading && <Panel title="Loading profile toolkit" meta="Resolving verified scope and revision evidence"><p>Loading books, hooks and sync projections…</p></Panel>}
    {query.error && <Notice tone="denied" title="Profile projection unavailable">{query.error.message}</Notice>}
    {data && !('books' in data) && <Notice tone={data.state === 'authentication_required' ? 'warning' : 'denied'} title={data.state === 'authentication_required' ? 'Sign in required' : 'Projection unavailable'}>{data.reason}</Notice>}

    {projection && <>
      <div className="dual-reader-bar">
        <div><strong>{projection.profile.displayName}</strong><span>{projection.profile.role}{projection.profile.industry ? ` · ${projection.profile.industry}` : ''}</span></div>
        <div><strong>Revision {projection.revision}</strong><span>{projection.state === 'empty' ? 'No scoped memory events' : `${projection.books.length} books in the recent revision window`}</span></div>
        <Pill>{projection.state}</Pill>
      </div>

      <DefinitionList items={[
        ['Scope', `${projection.scope.kind} · ${projection.scope.tenantId} · ${projection.scope.workspaceId}`],
        ['Memory boundary', projection.scope.kind === 'personal' ? 'User memory only' : 'Organization and Workspace memory'],
        ['Pending approvals', <Pill>{projection.sourceSummary.pendingApprovals}</Pill>],
        ['Pending readback', <Pill>{projection.sourceSummary.pendingReadback}</Pill>],
        ['Synchronized', <Pill>{projection.sourceSummary.synchronized}</Pill>],
        ['Canonical write', <Pill>{projection.boundaries.canonicalWrite}</Pill>],
      ]} />

      <Notice title="Evidence, not execution">Books, hooks and syncs are read-only projections. External mutation is governed only, and outbound sync remains undispatched.</Notice>
      {projection.sourceSummary.pendingApprovals > 0 && <Button variant="primary" onClick={() => navigate('approvals')}><ShieldCheck size={15} />Review {projection.sourceSummary.pendingApprovals} pending approval{projection.sourceSummary.pendingApprovals === 1 ? '' : 's'}</Button>}

      <Tabs items={sections} active={section} onChange={setSection} />

      {section === 'Books' && <>
        <Panel title="Book of Records" meta={`${projection.books.length} scoped books`} state={projection.state === 'observed' ? 'observed' : projection.state === 'empty' ? 'required' : 'sample'}>
          {projection.books.length === 0 ? <p>No books exist in this profile’s recent revision window.</p> : <DataTable
            headers={['Book', 'Type', 'State', 'Revision', 'Readback']}
            rows={projection.books.map((item, index) => [
              <button className="f-text-link" onClick={() => setSelectedBook(index)}><BookOpen size={13} />{item.title}</button>,
              item.kind,
              <Pill>{item.state}</Pill>,
              `r${item.revision}`,
              item.readback,
            ])}
            onRow={setSelectedBook}
          />}
        </Panel>
        {book && <Panel title={book.title} meta={`${book.kind} · revision ${book.revision}`}>
          <DefinitionList items={[
            ['Scope', book.scope],
            ['Evidence', book.evidence],
            ['Source revision', book.sourceRevision ?? 'Not supplied'],
            ['Host', book.host ?? 'Not supplied'],
            ['planHash', <code>{book.planHash}</code>],
            ['Evidence references', book.evidenceRefs.length ? book.evidenceRefs.join(' · ') : 'Not supplied'],
          ]} />
          <p>{book.body ?? 'This book has no document body. Its provenance and current state remain available.'}</p>
        </Panel>}
      </>}

      {section === 'Lifecycle hooks' && <Panel title="Lifecycle hooks" meta="Derived from revisioned events; no autonomous execution" state={projection.state === 'observed' ? 'observed' : 'sample'}>
        {projection.hooks.length === 0 ? <p>No lifecycle hooks exist in this profile.</p> : <DataTable
          headers={['Trigger', 'Event', 'State', 'Revision', 'Execution']}
          rows={projection.hooks.map(item => [
            <span><GitBranch size={13} /> {item.trigger}</span>,
            item.eventType,
            <Pill>{item.state}</Pill>,
            `r${item.revision}`,
            item.execution,
          ])}
        />}
      </Panel>}

      {section === 'Sync projections' && <Panel title="Synchronization" meta="Inbound evidence with outbound writes undispatched" state={projection.state === 'observed' ? 'observed' : 'sample'}>
        {projection.syncs.length === 0 ? <p>No sync projections exist in this profile.</p> : <DataTable
          headers={['Connection', 'Direction', 'State', 'Revision', 'Readback', 'Outbound']}
          rows={projection.syncs.map(item => [
            <span><RefreshCw size={13} /> {item.providerId} · {item.connectionId}</span>,
            item.direction,
            <Pill>{item.state}</Pill>,
            `r${item.revision}`,
            item.readback,
            item.outbound,
          ])}
        />}
      </Panel>}

      {section === 'Canonical records' && <Panel title="Canonical Fabric records" meta="Existing Fabric registry preserved inside the consolidated flow">
        <DataTable
          headers={['Name / ID', 'Scope / source', 'Evidence / revision', 'State']}
          rows={moduleRows.fabric.map(row => [<span className="primary-cell"><strong>{row[0]}</strong><small>Sample registry entry</small></span>, row[1], row[2], <Pill>{row[3]}</Pill>])}
        />
      </Panel>}
    </>}
  </div>
}
