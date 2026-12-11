import { existsSync, readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { internalCoreTools, publicTools, type McpToolDefinition } from './registry'

export function monorepoRoot() {
  const candidates = [process.env.SPINE_MONOREPO_ROOT, process.cwd(), resolve(process.cwd(), '../..'), '/app']
    .filter((candidate): candidate is string => Boolean(candidate))
  return candidates.find(candidate =>
    existsSync(resolve(candidate, 'apps/platform/contracts/marketplace-bindings/development.json')),
  ) ?? candidates[candidates.length - 1]
}

export function getInternalTools(): McpToolDefinition[] {
  const path = resolve(monorepoRoot(), 'apps/platform/contracts/marketplace-bindings/development.json')
  if (!existsSync(path)) return [...internalCoreTools]
  const document = JSON.parse(readFileSync(path, 'utf8')) as {
    packages: { id: string; name: string; category: string }[]
  }
  const known = new Set(internalCoreTools.map(tool => tool.name))
  const domainTools = document.packages
    .filter(pkg => pkg.id.startsWith('skill-') && !known.has(pkg.id))
    .map(pkg => ({
      name: pkg.id,
      description: `${pkg.name} · ${pkg.category}`,
      kind: 'read' as const,
      evidence: 'not_observed' as const,
      visibility: 'internal' as const,
    }))
  return [...internalCoreTools, ...domainTools]
}

export function getInternalTool(name: string) {
  return getInternalTools().find(tool => tool.name === name) ?? null
}

export function catalogSummary() {
  const internal = getInternalTools()
  return {
    public: publicTools.length,
    internal: internal.length,
    continuityBridge: ['project_context', 'relay_state', 'handoff_agent'],
    exposure: 'public_tools_only',
  }
}
