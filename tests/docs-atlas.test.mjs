import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, mkdirSync, writeFileSync } from 'node:fs'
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
  const small = { ...content, buildStages: [{ ...content.buildStages[0], files: ['present/file.ts', 'absent/file.ts'] }], components: [], channels: [], screens: [], references: {}, phases: [content.phases[0]], endpoints: { ...content.endpoints, source: '' } }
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

test('escapes table cell separators so a cell cannot break its table', () => {
  const tricky = { ...content, layers: [{ ...content.layers[0], title: 'A | B', question: 'Q?' }] }
  const layersPage = buildAtlasDocuments({ root, content: tricky, register }).find(doc => doc.id === 'atlas/overview').body
  assert.match(layersPage, /A \\\| B/)
})
