// Architecture atlas for the Docs app.
//
// The narrative in apps/docs/atlas/content.json was imported from the Spine
// architecture atlas (report dated 13 December 2026, snapshot c39a6bb). It is
// authored content. Everything this module states about the repository is
// recomputed from the tree being built: whether each cited path exists, and
// the decision register's current status. The register stays the binding
// authority; the atlas is a view over it.
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

export const atlasSection = 'Architecture atlas'
export const atlasPageIds = [
  'atlas/overview',
  'atlas/target-runtime',
  'atlas/layers',
  'atlas/journeys',
  'atlas/operating-flow',
  'atlas/build-stages',
  'atlas/kimi-sessions',
  'atlas/interactions',
  'atlas/components',
  'atlas/channels',
  'atlas/screens',
  'atlas/decisions',
  'atlas/service-api',
]

export function loadAtlasContent(root) {
  return JSON.parse(readFileSync(join(root, 'apps', 'docs', 'atlas', 'content.json'), 'utf8'))
}

export function loadRegister(root) {
  return JSON.parse(readFileSync(join(root, 'config', 'architecture', 'decision-register.json'), 'utf8'))
}

// Every repository path the atlas cites, once.
export function citedPaths(content) {
  const paths = [
    ...content.buildStages.flatMap(stage => stage.files ?? []),
    ...content.components.map(component => component.path),
    ...Object.values(content.references).map(reference => reference.path),
    ...content.channels.flatMap(channel => channel.members.map(member => member.path)),
    ...content.screens.map(screen => screen.path),
    content.endpoints?.source,
    ...(content.kimiSessions ?? []).flatMap(session => session.deliverables.flatMap(item => item.paths)),
  ]
  return [...new Set(paths.filter(path => typeof path === 'string' && path.trim()))].sort()
}

const months = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December']
const longDate = iso => {
  const [year, month, day] = iso.split('-').map(Number)
  return `${day} ${months[month - 1]} ${year}`
}

// Markdown text from authored strings: no raw HTML can survive, and @ is
// encoded so a package version (name@1.2.3) never becomes an email link.
const text = value => String(value ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/@/g, '&#64;')
const cell = value => text(value).replace(/\|/g, '\\|').replace(/\s*\n\s*/g, ' ')
const code = value => `\`${String(value).replace(/`/g, "'")}\``
const table = (headers, rows) => [
  `| ${headers.join(' | ')} |`,
  `| ${headers.map(() => '---').join(' | ')} |`,
  ...rows.map(row => `| ${row.join(' | ')} |`),
].join('\n')
const list = items => items.map(item => `- ${item}`).join('\n')
const numbered = items => items.map((item, index) => `${index + 1}. ${item}`).join('\n')
// Where a Kimi deliverable reached main, as traced from the full history.
const reachedLabel = reached => ({
  own: () => `Own commit ${code(reached.commit)}`,
  root: () => `Inside root snapshot ${code(reached.commit)}`,
  partial: () => `Partly, via ${code(reached.commit)} (${text(reached.note)})`,
  late: () => `Late, via ${code(reached.commit)} (${text(reached.note)})`,
  'not-on-main': () => `Not on main (${text(reached.note)})`,
  superseded: () => `Superseded (${text(reached.note)})`,
  'not-committed': () => reached.note ? `Not committed (${text(reached.note)})` : 'Not committed',
  decision: () => `Recorded as a decision (${text(reached.note)})`,
}[reached.kind] ?? (() => text(reached.kind)))()
const pageLink = (id, label) => `[${text(label)}](#doc=${encodeURIComponent(id)})`

export function buildAtlasDocuments({ root, content, register }) {
  const exists = new Map()
  const present = path => {
    if (!exists.has(path)) exists.set(path, existsSync(join(root, path)))
    return exists.get(path)
  }
  const pathState = path => `${code(path)} · ${present(path) ? 'present' : 'not in this build'}`
  const paths = citedPaths(content)
  const presentCount = paths.filter(present).length

  const decisions = register?.decisions ?? []
  const byStatus = status => decisions.filter(decision => decision.status === status)
  const inProgress = decisions.filter(decision => decision.implementationStatus === 'in_progress')
  const pendingCount = inProgress.reduce((total, decision) => total + (decision.pendingEvidence?.length ?? 0), 0)
  const registerLine = `${byStatus('accepted').length} accepted · ${byStatus('proposed').length} proposed · ${byStatus('superseded').length} superseded`

  const { meta } = content
  const provenance = `> Narrative authored as of ${longDate(meta.reportDate)} (snapshot ${code(meta.sourceSnapshot.slice(0, 7))}). Repository facts are recomputed from this build. Binding decisions live in the decision register; where this atlas and the register differ, the register wins.`
  const phaseTitle = index => content.phases[index]?.title ?? `Stage ${Number(index) + 1}`
  const layerTitle = index => content.layers[index]?.title ?? `Layer ${Number(index) + 1}`
  const componentTitle = id => content.components.find(component => component.id === id)?.title ?? id
  const page = (id, title, sections) => ({ id, section: atlasSection, title, body: [`# ${title}`, provenance, ...sections].join('\n\n') + '\n' })
  const decisionState = id => {
    const decision = decisions.find(item => item.id === id)
    return decision ? `${code(id)} ${text(decision.status)} · ${text(decision.implementationStatus ?? 'implementation status not recorded')}` : `${code(id)} not in register`
  }
  const direction = content.direction
  const amendments = direction.amendments ?? []
  const amendedLine = amendments.length ? `, amended on ${amendments.map(amendment => longDate(amendment.date)).join(' and ')}` : ''

  const overview = page('atlas/overview', 'Architecture atlas', [
    `${text(meta.subtitle)}. One view of how Spine works: its layers, user journeys, infrastructure, actions and events, and where each stage stands.`,
    'Read it in two orders. The operating flow and build stages follow the product journey, from connecting a tool to verifying a change. The code channels, like `docs/planning/BUILD_SEQUENCE.md`, follow code dependencies.',
    '## Where things stand in this build',
    list([
      `${presentCount} of ${paths.length} cited repository paths exist in this build. The rest are listed as "not in this build" on the page that cites them.`,
      `Decision register: ${registerLine}. ${inProgress.length} decisions are in progress with ${pendingCount} items of evidence still owed.`,
      `Target runtime and acceptance gates: ${pageLink('atlas/target-runtime', 'recorded as direction')}${amendedLine}, not as live state.`,
    ]),
    '## The stages at a glance',
    table(['#', 'Stage', 'Question it answers', 'Status in the atlas report', 'Cited files in this build'], content.buildStages.map((stage, index) => {
      const files = stage.files ?? []
      return [String(index + 1), cell(phaseTitle(index)), cell(content.phases[index]?.question ?? ''), cell(stage.status), `${files.filter(present).length} of ${files.length}`]
    })),
    '## The layers',
    table(['#', 'Layer', 'Question', 'In short'], content.layers.map((layer, index) => [String(index + 1), cell(layer.title), cell(layer.question), cell(layer.summary)])),
    '## Pages',
    list(atlasPageIds.slice(1).map(id => pageLink(id, titles[id]))),
  ])

  const targetRuntime = page('atlas/target-runtime', titles['atlas/target-runtime'], [
    `Direction recorded on ${longDate(direction.date)}. ${text(direction.source)}`,
    '## Target runtime',
    table(['Layer', 'Runtime and responsibility'], direction.targetRuntime.map(row => [cell(row.layer), cell(row.runtime)])),
    ...(amendments.length ? [
      `## Amended since ${longDate(direction.date)}`,
      'The table above is kept as it was directed. Later decisions change parts of it; register status is read from this build.',
      ...amendments.map(amendment => [
        `### ${longDate(amendment.date)}: ${decisionState(amendment.decision)}`,
        text(amendment.summary),
        `Source: ${text(amendment.source)}. Supersedes ${amendment.supersedes.map(decisionState).join('; ')}.`,
      ].join('\n\n')),
    ] : []),
    '## The end-to-end loop',
    text(direction.loop.statement),
    'Each step lists the atlas stages that implement it, how many of their cited files exist in this build, and the current register status of the decisions that govern it.',
    table(['#', 'Step', 'Atlas stages', 'Cited files in this build', 'Governing decisions (register status)'], direction.loop.steps.map((step, index) => {
      const files = [...new Set(step.phases.flatMap(phase => content.buildStages[phase]?.files ?? []))]
      return [
        String(index + 1),
        cell(step.step),
        cell(step.phases.map(phaseTitle).join(', ')),
        `${files.filter(present).length} of ${files.length}`,
        step.decisions.map(id => decisionState(id).replace(/\|/g, '\\|')).join('; '),
      ]
    })),
    '## Acceptance gates, in order',
    ...direction.gates.flatMap(gate => [
      `### ${text(gate.title)}`,
      numbered(gate.flow.map(text)),
      '**Controls that must hold**',
      list(gate.controls.map(text)),
      `Not proof: ${text(gate.notProof)}`,
    ]),
    `The first live proof needs ${direction.firstProofNeeds.map(text).join(', ')}. It does not need ${direction.firstProofExcludes.map(text).join(', ')}.`,
  ])

  const layers = page('atlas/layers', titles['atlas/layers'], content.layers.flatMap((layer, index) => [
    `## ${index + 1}. ${text(layer.title)}`,
    `*${text(layer.question)}*`,
    text(layer.summary),
    `**How it works.** ${text(layer.how)}`,
    text(layer.detail),
    `**Example.** ${text(layer.example)}`,
    `**What travels with the request.** ${text(layer.carries)}`,
    layer.explainer ? text(layer.explainer) : '',
  ].filter(Boolean)))

  const journeys = page('atlas/journeys', titles['atlas/journeys'], [
    '## Account A-42: from sign-in to a verified change',
    table(['#', 'Step', 'What happens', 'Result', 'Boundary', 'Stage', 'Layer'], content.journey.map((step, index) => [String(index + 1), cell(step.title), cell(step.description), cell(step.result), cell(step.note), cell(phaseTitle(step.phase)), cell(layerTitle(step.layer))])),
    '## The same account, seen by each role',
    table(['Role', 'Question', 'What they see', 'Decision', 'Record', 'Layer'], content.roles.map(role => [cell(role.role), cell(role.question), cell(role.sees), cell(role.decision), cell(role.reference), cell(layerTitle(role.layer))])),
    '## Founder Ops for Customer Zero',
    numbered(content.founderJourney.map(step => `**${text(step.title)}.** ${text(step.description)} *(${text(step.reference)})*`)),
  ])

  const operatingFlow = page('atlas/operating-flow', titles['atlas/operating-flow'], content.phases.flatMap((phase, index) => [
    `## ${index + 1}. ${text(phase.title)} · ${text(phase.area)}`,
    `*${text(phase.question)}* Layer: ${text(layerTitle(phase.layer))}.`,
    text(phase.description),
    `**Input → output.** ${text(phase.input)} → ${text(phase.output)}`,
    '**Actions to verify**',
    numbered(phase.verify.map(text)),
    `**Failure test.** ${text(phase.test)}`,
    `**Outcome.** ${text(phase.outcome)}`,
    `**Example.** ${text(phase.example)}`,
    phase.dependsOn.length ? `**Depends on.** ${phase.dependsOn.map(dependency => text(phaseTitle(dependency))).join(', ')}` : '',
    phase.refs.length ? '**Code references**' : '',
    phase.refs.length ? list(phase.refs.map(ref => {
      const reference = content.references[ref]
      return reference ? `${pathState(reference.path)} — ${text(reference.description)}` : `${code(ref)} · no path recorded`
    })) : '',
  ].filter(Boolean)))

  const sessions = content.kimiSessions ?? []
  const builtInStage = index => {
    const items = sessions.flatMap(session => session.deliverables.filter(item => item.stage === index).map(item => ({ session, item })))
    return items.length ? ['**Built in Kimi sessions**', list(items.map(({ session, item }) => `${session.id} · **${text(item.what)}.** ${item.values.map(text).join('; ')}. ${reachedLabel(item.reached)}.`))] : []
  }
  const filesInBuild = item => item.paths.length ? `${item.paths.filter(present).length} of ${item.paths.length} in this build` : '—'
  const kimiSessions = page('atlas/kimi-sessions', titles['atlas/kimi-sessions'], [
    'Every session and task Kimi ran between 12 August and 14 December 2026, with the concrete values reported in the conversation. "Reached main" was traced on 14 December 2026 from the full commit history (see the Kimi session ledger). "Files" is recomputed for this build.',
    table(['Session', 'Dates', 'Theme', 'Deliverables', 'Own commit', 'Inside a snapshot', 'Partly or late', 'Not on main or not committed', 'Superseded or decision'], sessions.map(session => {
      const kinds = session.deliverables.map(item => item.reached.kind)
      const count = (...wanted) => String(kinds.filter(kind => wanted.includes(kind)).length)
      return [session.id, cell(session.dates), cell(session.theme), String(session.deliverables.length), count('own'), count('root'), count('partial', 'late'), count('not-on-main', 'not-committed'), count('superseded', 'decision')]
    })),
    ...sessions.flatMap(session => [
      `## ${session.id} · ${text(session.dates)} · ${text(session.theme)}`,
      `**Intent.** ${text(session.intent)}`,
      `**Outcome.** ${text(session.outcome)}`,
      table(['Deliverable', 'Concrete values', 'Stage', 'Reached main', 'Files'], session.deliverables.map(item => [cell(item.what), cell(item.values.join('; ')), cell(item.stage === null ? item.area : phaseTitle(item.stage)), reachedLabel(item.reached), filesInBuild(item)])),
    ]),
  ])

  const buildStages = page('atlas/build-stages', titles['atlas/build-stages'], content.buildStages.flatMap((stage, index) => [
    `## ${index + 1}. ${text(phaseTitle(index))} · ${text(stage.status)}`,
    `**Aim.** ${text(stage.aim)}`,
    `**Found (atlas report).** ${text(stage.found)}`,
    `**Gap.** ${text(stage.gap)}`,
    `**Data.** ${text(stage.data)}`,
    `**Infrastructure.** ${text(stage.infra)}`,
    `**Stores.** ${text(stage.stores)}`,
    `**Test.** ${text(stage.test)}`,
    stage.workers?.length ? `**Workers.** ${stage.workers.map(code).join(', ')}` : '',
    (stage.files ?? []).length ? '**Files**' : '',
    (stage.files ?? []).length ? list(stage.files.map(pathState)) : '',
    ...builtInStage(index),
  ].filter(Boolean)))

  const interactions = page('atlas/interactions', titles['atlas/interactions'], [
    ...Object.values(content.interactions).flatMap(pattern => [
      `## ${text(pattern.label)}`,
      `${text(pattern.from)} → ${text(pattern.via)} → ${text(pattern.to)}`,
      `**How.** ${text(pattern.method)}`,
      `**Continuity.** ${text(pattern.continuity)}`,
      `**Example.** ${text(pattern.example)}`,
      `**Limit.** ${text(pattern.limit)}`,
      pattern.ids?.length ? `**Components.** ${pattern.ids.map(id => text(componentTitle(id))).join(', ')}` : '',
      pattern.tools?.length ? `**MCP tools.** ${pattern.tools.map(code).join(', ')}` : '',
    ].filter(Boolean)),
    '## Spine Network MCP tool families',
    table(['Family', 'Purpose', 'Component', 'Tools'], content.toolFamilies.map(family => [cell(family.family), cell(family.purpose), cell(componentTitle(family.component)), family.tools.map(code).join(' ')])),
  ])

  const components = page('atlas/components', titles['atlas/components'], [
    table(['Kind', 'Question', 'Description', 'How to verify'], Object.values(content.kinds).map(kind => [cell(kind.plural), cell(kind.question), cell(kind.description), cell(kind.action)])),
    ...Object.entries(content.kinds).flatMap(([key, kind]) => {
      const members = content.components.filter(component => component.kind === key)
      return members.length ? [
        `## ${text(kind.plural)} (${members.length})`,
        table(['Component', 'Layer', 'Role', 'Path', 'Why it exists'], members.map(component => [cell(component.title), cell(layerTitle(component.layer)), cell(component.role), component.path ? pathState(component.path) : '—', cell(component.why)])),
      ] : []
    }),
    '## Findings recorded by the atlas report',
    list(Object.entries(content.componentNotes).map(([id, note]) => `**${text(componentTitle(id))}.** ${text(note)}`)),
  ])

  const channels = page('atlas/channels', titles['atlas/channels'], content.channels.flatMap(channel => [
    `## ${text(channel.id)}. ${text(channel.name)}`,
    table(['Path', 'Stages', 'Responsibility'], channel.members.map(member => [pathState(member.path), cell(member.stages.map(phaseTitle).join(', ')), cell(member.note)])),
  ]))

  const apps = [...new Set(content.screens.map(screen => screen.app))]
  const screens = page('atlas/screens', titles['atlas/screens'], apps.flatMap(app => {
    const members = content.screens.filter(screen => screen.app === app)
    return [
      `## ${text(app)} (${members.length})`,
      table(['Screen', 'Route', 'Stage', 'Shows', 'Data feed', 'Source'], members.map(screen => [cell(screen.name), cell(screen.route), cell(phaseTitle(screen.stage)), cell(screen.fields), cell(screen.feed), screen.path ? pathState(screen.path) : '—'])),
    ]
  }))

  const decisionsPage = page('atlas/decisions', titles['atlas/decisions'], [
    '## Register status in this build',
    `${registerLine}. Read from ${code('config/architecture/decision-register.json')}.`,
    '### In progress, with evidence still owed',
    inProgress.length ? list(inProgress.map(decision => `**${text(decision.title)}** (${code(decision.id)})\n${(decision.pendingEvidence ?? []).map(item => `  - ${text(item)}`).join('\n')}`)) : 'None.',
    '### Proposed, awaiting the founder',
    byStatus('proposed').length ? list(byStatus('proposed').map(decision => `**${text(decision.title)}** (${code(decision.id)}) · proposed`)) : 'None.',
    '## Decisions recorded in the atlas report',
    ...content.decisions.flatMap(group => [
      `### ${text(group.title)} · ${text(group.kind)}`,
      list(group.items.map(item => `**${text(item.title)}.** ${text(item.text)}`)),
    ]),
  ])

  const endpoints = content.endpoints
  const serviceApi = page('atlas/service-api', titles['atlas/service-api'], [
    `${text(endpoints.policy)}`,
    `Contract ${code(endpoints.contract)} (${code(endpoints.version)}), reader scope ${code(endpoints.readerScope)}. Source: ${pathState(endpoints.source)}.`,
    table(['Method', 'Path', 'Access', 'Scope', 'Purpose', 'Fields'], endpoints.endpoints.map(endpoint => [code(endpoint.method), code(endpoint.path), cell(endpoint.access), endpoint.scope ? code(endpoint.scope) : '—', cell(endpoint.purpose ?? ''), cell((endpoint.fields ?? []).join(', '))])),
    '## Deployments reported in the atlas, not observed by this build',
    table(['Service', 'Worker', 'Reported date', 'Version', 'Bindings'], content.reportedDeployments.map(deployment => [cell(deployment.service), code(deployment.worker), cell(deployment.reportedDate), code(deployment.version), cell(Object.entries(deployment.bindings ?? {}).map(([kind, count]) => `${kind} ${count}`).join(', '))])),
  ])

  return [overview, targetRuntime, layers, journeys, operatingFlow, buildStages, kimiSessions, interactions, components, channels, screens, decisionsPage, serviceApi]
}

const titles = {
  'atlas/overview': 'Architecture atlas',
  'atlas/target-runtime': 'Target runtime and acceptance gates',
  'atlas/layers': 'Architecture layers',
  'atlas/journeys': 'User journeys',
  'atlas/operating-flow': 'Operating flow',
  'atlas/build-stages': 'Build stages and status',
  'atlas/kimi-sessions': 'Kimi sessions, traced',
  'atlas/interactions': 'Interactions and MCP tools',
  'atlas/components': 'Component inventory',
  'atlas/channels': 'Code channels',
  'atlas/screens': 'Screens and data feeds',
  'atlas/decisions': 'Decisions',
  'atlas/service-api': 'Service Management API',
}
