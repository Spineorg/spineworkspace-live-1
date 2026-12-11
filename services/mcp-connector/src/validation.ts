import Ajv, { type ValidateFunction } from 'ajv'
import addFormats from 'ajv-formats'
import type { PublicMcpTool } from './registry'

const ajv = new Ajv({ allErrors: true, strict: false, coerceTypes: false })
addFormats(ajv)
const validators = new Map<string, ValidateFunction>()

export function validateToolArguments(tool: PublicMcpTool, args: Record<string, unknown>) {
  let validate = validators.get(tool.name)
  if (!validate) {
    validate = ajv.compile(tool.inputSchema)
    validators.set(tool.name, validate)
  }
  if (validate(args)) return []
  return (validate.errors ?? []).map(error => `${error.instancePath || '/'} ${error.message ?? 'is invalid'}`)
}

const credentialKey = /^(authorization|proxy-authorization|cookie|set-cookie|password|passwd|secret|token|access[_-]?token|refresh[_-]?token|api[_-]?key|client[_-]?secret|private[_-]?key)$/i

export function findCredentialField(value: unknown, path = '$'): string | null {
  if (Array.isArray(value)) {
    for (let index = 0; index < value.length; index += 1) {
      const found = findCredentialField(value[index], `${path}[${index}]`)
      if (found) return found
    }
    return null
  }
  if (!value || typeof value !== 'object') return null
  for (const [key, child] of Object.entries(value)) {
    const childPath = `${path}.${key}`
    if (credentialKey.test(key)) return childPath
    if (/(?:^|_)url$/i.test(key) && typeof child === 'string') {
      try {
        const url = new URL(child)
        if (url.username || url.password || [...url.searchParams.keys()].some(parameter => credentialKey.test(parameter))) return childPath
      } catch {
        // Schema validation reports malformed URLs where a URL format is required.
      }
    }
    const found = findCredentialField(child, childPath)
    if (found) return found
  }
  return null
}

export function stableStringify(value: unknown): string {
  if (value === null || typeof value !== 'object') return JSON.stringify(value)
  if (Array.isArray(value)) return `[${value.map(item => stableStringify(item)).join(',')}]`
  const entries = Object.entries(value as Record<string, unknown>)
    .filter(([, child]) => child !== undefined)
    .sort(([left], [right]) => left.localeCompare(right))
  return `{${entries.map(([key, child]) => `${JSON.stringify(key)}:${stableStringify(child)}`).join(',')}}`
}
