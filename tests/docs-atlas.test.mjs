import test from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, mkdtempSync, mkdirSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { atlasPageIds, buildAtlasDocuments, citedPaths, loadAtlasContent, loadRegister } from '../apps/docs/scripts/atlas.mjs'

const root = new URL('..', import.meta.url).pathname
const content = loadAtlasContent(root)

function fixtureRoot(files) {
  const dir = mkdtempSync(join(tmpdir(), 'atlas-'))
  for (const file of files) {
    mkdirSync(join(dir, file, '..'), { recursive: true })
    writeFileSync(join(dir, file), 'x')
  }
  return dir
}

const register = {
  decisions: [
    { id: 'a', title: 'Accepted one', status: 'accepted', implementationStatus: 'in_progress', pendingEvidence: ['Observe the inbound loop'] },
    { id: 'b', title: 'Proposed one', status: 'proposed', implementationStatus: 'declared' },
    { id: 'c', title: 'Old one', status: 'superseded', supersededBy: 'a' },
  ],
}

test('imports every atlas dataset at its reported size', () => {
  assert.equal(content.layers.length, 9)
  assert.equal(content.phases.length, 12)
  assert.equal(content.buildStages.length, 12)
  assert.equal(content.journey.length, 15)
  assert.equal(content.roles.length, 4)
  assert.equal(content.founderJourney.length, 6)
  assert.equal(content.components.length, 114)
  assert.equal(content.channels.length, 10)
  assert.deepEqual(Object.keys(content.interactions).sort(), ['a2a', 'a2p', 'p2p'])
  assert.match(content.meta.sourceSnapshot, /^c39a6bb[0-9a-f]{33}$/)
})

test('generates the atlas as one Docs section with a fixed set of pages', () => {
  const docs = buildAtlasDocuments({ root, content, register })
  assert.deepEqual(docs.map(doc => doc.id), atlasPageIds)
  for (const doc of docs) {
    assert.equal(doc.section, 'Architecture atlas')
    assert.ok(doc.title.length > 3, doc.id)
    assert.ok(doc.body.startsWith(`# ${doc.title}`), doc.id)
  }
})

test('recomputes every cited repository path from the tree being built', () => {
  const small = { ...content, buildStages: [{ ...content.buildStages[0], files: ['present/file.ts', 'absent/file.ts'] }], components: [], channels: [], screens: [], references: {}, phases: [content.phases[0]], endpoints: { ...content.endpoints, source: '' }, kimiSessions: [] }
  const dir = fixtureRoot(['present/file.ts'])
  assert.deepEqual(citedPaths(small), ['absent/file.ts', 'present/file.ts'])
  const docs = buildAtlasDocuments({ root: dir, content: small, register })
  const overview = docs.find(doc => doc.id === 'atlas/overview').body
  assert.match(overview, /1 of 2 cited repository paths exist in this build/)
  const stages = docs.find(doc => doc.id === 'atlas/build-stages').body
  assert.match(stages, /`present\/file\.ts` · present/)
  assert.match(stages, /`absent\/file\.ts` · not in this build/)
})

test('records the target runtime and keeps the headless integration gate ahead of Founder Ops', () => {
  const page = buildAtlasDocuments({ root, content, register }).find(doc => doc.id === 'atlas/target-runtime').body
  assert.match(page, /not a claim that it is live/)
  const gate1 = page.indexOf('Gate 1')
  const gate2 = page.indexOf('Gate 2')
  assert.ok(gate1 > 0 && gate2 > gate1, 'Gate 1 must precede Gate 2')
  for (const step of ['Authenticate', 'Discover', 'Connect', 'Activate', 'Sync', 'Persist', 'Read the stored record back']) {
    assert.ok(page.indexOf(step, gate1) > gate1 && page.indexOf(step, gate1) < gate2, `${step} belongs to Gate 1`)
  }
  assert.match(page, /Not proof: Founder Ops, a Workbench screen, a public health check/)
})

test('records the closed loop in order, with each step\'s status computed for this build', () => {
  const page = buildAtlasDocuments({ root, content, register }).find(doc => doc.id === 'atlas/target-runtime').body
  const start = page.indexOf('## The end-to-end loop')
  assert.ok(start > 0 && start < page.indexOf('Gate 1'), 'the loop comes before the gates')
  let last = start
  for (const step of ['Connectors, MCP servers and plugins', 'Data flows in', 'schema mapper and resolver', 'JSONB data, files and images', 'Human Workbench', 'Twin reads from Spine Fabric and the agentic memory layer', 'writeback made in the customer', 're-ingested into Spine']) {
    const at = page.indexOf(step, last)
    assert.ok(at > last, `${step} is out of order or missing`)
    last = at
  }
  // The register passed in has none of these ids, so the page must say so.
  assert.match(page, /`governed-execution-chain` not in register/)
  const live = buildAtlasDocuments({ root, content, register: loadRegister(root) }).find(doc => doc.id === 'atlas/target-runtime').body
  assert.match(live, /`governed-execution-chain` accepted · /)
})

const reachedKinds = ['own', 'root', 'partial', 'late', 'not-on-main', 'superseded', 'not-committed', 'decision']

test('traces every Kimi session in order with concrete, stage-mapped deliverables', () => {
  assert.deepEqual(content.kimiSessions.map(session => session.id), ['S1', 'S2', 'S3', 'S4', 'S5', 'S6', 'S7', 'S8', 'S9', 'S10', 'S11'])
  const deliverables = content.kimiSessions.flatMap(session => session.deliverables)
  assert.ok(deliverables.length >= 60, `only ${deliverables.length} deliverables traced`)
  for (const item of deliverables) {
    assert.ok(item.what && Array.isArray(item.values) && Array.isArray(item.paths), item.what)
    assert.ok(reachedKinds.includes(item.reached.kind), `${item.what}: ${item.reached.kind}`)
    if (['own', 'root', 'partial', 'late'].includes(item.reached.kind)) assert.match(item.reached.commit, /^[0-9a-f]{7}$/, item.what)
    assert.ok(item.stage === null ? Boolean(item.area) : Number.isInteger(item.stage) && item.stage >= 0 && item.stage < 12, item.what)
  }
  const page = buildAtlasDocuments({ root, content, register }).find(doc => doc.id === 'atlas/kimi-sessions').body
  let last = 0
  for (const session of content.kimiSessions) {
    const at = page.indexOf(`## ${session.id} ·`, last)
    assert.ok(at > last, `${session.id} is out of order or missing`)
    last = at
  }
  assert.match(page, /1,083/)
  assert.match(page, /Inside root snapshot `9110d52`/)
})

test('lists Kimi deliverables under the build stage they belong to, with presence recomputed', () => {
  const stages = buildAtlasDocuments({ root, content, register }).find(doc => doc.id === 'atlas/build-stages').body
  const connectorStage = stages.slice(stages.indexOf('## 3. Connector setup'), stages.indexOf('## 4.'))
  assert.match(connectorStage, /\*\*Built in Kimi sessions\*\*/)
  assert.match(connectorStage, /1,083/)
  const empty = fixtureRoot([])
  const page = buildAtlasDocuments({ root: empty, content, register }).find(doc => doc.id === 'atlas/kimi-sessions').body
  assert.match(page, /0 of \d+ in this build/)
  assert.doesNotMatch(page, /[1-9]\d* of \d+ in this build/)
})

test('every decision the loop cites records its implementation status and real evidence', () => {
  const live = loadRegister(root)
  for (const id of new Set(content.direction.loop.steps.flatMap(step => step.decisions))) {
    const decision = live.decisions.find(item => item.id === id)
    assert.ok(decision, `${id} is not in the register`)
    assert.ok(['declared', 'in_progress', 'verified', 'blocked'].includes(decision.implementationStatus), `${id} has no implementation status`)
    if (decision.implementationStatus === 'in_progress') assert.ok(decision.pendingEvidence?.length > 0, `${id} lists no pending evidence`)
    for (const path of decision.evidence) assert.ok(existsSync(join(root, path)), `${id} cites missing evidence ${path}`)
  }
})

test('the loop cites only decisions that are still binding', () => {
  const live = loadRegister(root)
  for (const step of content.direction.loop.steps) {
    for (const id of step.decisions) {
      const decision = live.decisions.find(item => item.id === id)
      assert.equal(decision?.status, 'accepted', `loop step "${step.step.slice(0, 40)}" cites ${id}, which is ${decision?.status ?? 'missing'}`)
    }
  }
})

test('records each later amendment to the direction against the register, without rewriting the dated direction', () => {
  const live = loadRegister(root)
  const amendments = content.direction.amendments ?? []
  assert.ok(amendments.length > 0, 'the 15 December app-lineup decision is recorded as an amendment')
  for (const amendment of amendments) {
    assert.ok(amendment.date > content.direction.date, `${amendment.decision} amends a later date than the direction`)
    assert.equal(live.decisions.find(item => item.id === amendment.decision)?.status, 'accepted', `${amendment.decision} is binding`)
    for (const id of amendment.supersedes) assert.equal(live.decisions.find(item => item.id === id)?.supersededBy, amendment.decision, `${id} is superseded by ${amendment.decision}`)
  }

  const amended = { ...content, direction: { ...content.direction, amendments: [{ date: '2026-12-15', decision: 'a', supersedes: ['c'], summary: 'Customer apps are Marketing, Platform and Workspace.' }] } }
  const docs = buildAtlasDocuments({ root, content: amended, register })
  const page = docs.find(doc => doc.id === 'atlas/target-runtime').body
  const at = page.indexOf('## Amended since')
  assert.ok(at > page.indexOf('## Target runtime') && at < page.indexOf('## The end-to-end loop'), 'amendments follow the dated runtime table')
  const section = page.slice(at, page.indexOf('## The end-to-end loop'))
  assert.match(section, /15 December 2026/)
  assert.match(section, /Customer apps are Marketing, Platform and Workspace\./)
  assert.match(section, /`a` accepted/)
  assert.match(section, /`c` superseded/)
  assert.match(page, new RegExp(content.direction.targetRuntime[0].runtime.slice(0, 40).replace(/[.*+?^${}()|[\]\\]/g, '\\$&')), 'the dated runtime statement is kept as written')
  assert.match(docs.find(doc => doc.id === 'atlas/overview').body, /amended on 15 December 2026/)
})

test('takes decision status from the register, never from the atlas narrative', () => {
  const docs = buildAtlasDocuments({ root, content, register })
  const decisions = docs.find(doc => doc.id === 'atlas/decisions').body
  assert.match(decisions, /1 accepted · 1 proposed · 1 superseded/)
  assert.match(decisions, /Observe the inbound loop/)
  assert.doesNotMatch(decisions, /Proposed one[^\n]*accepted/)
})

test('states provenance and the evidence boundary on every page', () => {
  for (const doc of buildAtlasDocuments({ root, content, register })) {
    assert.match(doc.body, /authored as of 13 December 2026 \(snapshot `c39a6bb`\)/, doc.id)
    assert.match(doc.body, /Repository facts are recomputed from this build/, doc.id)
  }
})

test('emits no raw HTML, external report links or personal identifiers', () => {
  for (const doc of buildAtlasDocuments({ root, content, register })) {
    assert.doesNotMatch(doc.body, /<\/?[a-z][a-z0-9]*[\s>]/i, doc.id)
    assert.doesNotMatch(doc.body, /chatgpt\.site|bitbucket\.org|nirmpapri/i, doc.id)
  }
})

test('encodes @ in prose so package versions never render as email links', () => {
  const page = buildAtlasDocuments({ root, content, register }).find(doc => doc.id === 'atlas/kimi-sessions').body
  assert.match(page, /iw-spine-network&#64;1\.1\.0/)
  for (const doc of buildAtlasDocuments({ root, content, register })) {
    const prose = doc.body.replace(/`[^`]*`/g, '')
    assert.doesNotMatch(prose, /[A-Za-z0-9._-]@[A-Za-z0-9]/, doc.id)
  }
})

test('escapes table cell separators so a cell cannot break its table', () => {
  const tricky = { ...content, layers: [{ ...content.layers[0], title: 'A | B', question: 'Q?' }] }
  const layersPage = buildAtlasDocuments({ root, content: tricky, register }).find(doc => doc.id === 'atlas/overview').body
  assert.match(layersPage, /A \\\| B/)
})
