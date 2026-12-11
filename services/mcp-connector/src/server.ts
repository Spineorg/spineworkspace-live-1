import type { AuthSuccess, McpScope } from './auth'
import { missingScopes, scopeFailure } from './auth'
import { callTool } from './handlers'
import { getPublicTool, publicToolKind, publicTools } from './registry'
import type { InvocationReceiptStore } from './receipts'

export const SUPPORTED_PROTOCOL_VERSIONS = ['2026-07-28', '2025-11-25', '2025-06-18', '2024-11-05'] as const

type JsonRpcId = string | number
type JsonObject = Record<string, unknown>
type ProtocolResponse = { status: number; body?: unknown }

export type McpProtocolOptions = {
  receipts: InvocationReceiptStore
  fetchImpl?: typeof fetch
  now?: () => Date
}

const isObject = (value: unknown): value is JsonObject => Boolean(value) && typeof value === 'object' && !Array.isArray(value)
const response = (id: JsonRpcId, result: unknown): ProtocolResponse => ({ status: 200, body: { jsonrpc: '2.0', id, result } })
const failure = (id: JsonRpcId | null, code: number, message: string, data?: unknown): ProtocolResponse => ({
  status: 200,
  body: { jsonrpc: '2.0', id, error: { code, message, ...(data === undefined ? {} : { data }) } },
})
const denied = (scope: McpScope): ProtocolResponse => {
  const failure = scopeFailure(scope)
  return { status: 403, body: { error: failure.error, error_description: failure.message, required_scope: scope } }
}

export class McpProtocol {
  private readonly inFlight = new Map<string, AbortController>()

  constructor(private readonly options: McpProtocolOptions) {}

  private requestKey(auth: AuthSuccess, id: JsonRpcId) {
    return `${auth.principal.tenantId}:${auth.principal.workspaceId}:${auth.principal.subjectType}:${auth.principal.subjectId}:${typeof id}:${String(id)}`
  }

  private scope(auth: AuthSuccess, required: McpScope[]) {
    const missing = missingScopes(auth.principal, required)
    return missing.length ? denied(missing[0]) : null
  }

  async handle(message: unknown, auth: AuthSuccess, correlationId: string): Promise<ProtocolResponse> {
    if (!isObject(message) || message.jsonrpc !== '2.0' || typeof message.method !== 'string') {
      return failure(null, -32600, 'Invalid JSON-RPC 2.0 request')
    }
    const id = message.id
    if (id === undefined) {
      if (message.method === 'notifications/cancelled') {
        const params = isObject(message.params) ? message.params : {}
        const requestId = params.requestId
        if (typeof requestId === 'string' || typeof requestId === 'number') {
          this.inFlight.get(this.requestKey(auth, requestId))?.abort(new Error('client_cancelled'))
        }
      }
      return { status: 202 }
    }
    if ((typeof id !== 'string' && typeof id !== 'number') || !Number.isFinite(typeof id === 'number' ? id : 0)) {
      return failure(null, -32600, 'A string or finite numeric request id is required')
    }

    switch (message.method) {
      case 'initialize': {
        const params = isObject(message.params) ? message.params : {}
        const requested = typeof params.protocolVersion === 'string' ? params.protocolVersion : SUPPORTED_PROTOCOL_VERSIONS[0]
        const protocolVersion = SUPPORTED_PROTOCOL_VERSIONS.includes(requested as typeof SUPPORTED_PROTOCOL_VERSIONS[number])
          ? requested
          : SUPPORTED_PROTOCOL_VERSIONS[0]
        return response(id, {
          protocolVersion,
          capabilities: {
            tools: { listChanged: false },
            resources: { subscribe: false, listChanged: false },
          },
          serverInfo: { name: 'spineworkspace-network', version: '2.0.0' },
          instructions: 'One authenticated Spine Network connection with 29 public semantic tools. Actions are governed; a proposal or approval is not execution evidence.',
        })
      }
      case 'ping':
        return response(id, {})
      case 'tools/list': {
        const denied = this.scope(auth, ['mcp.read'])
        return denied ?? response(id, { tools: publicTools })
      }
      case 'resources/list': {
        const denied = this.scope(auth, ['mcp.read'])
        if (denied) return denied
        const resources = this.options.receipts.list(auth.principal).map(receipt => ({
          uri: receipt.uri,
          name: `Invocation receipt ${receipt.receiptId}`,
          description: `${receipt.tool} · ${receipt.state} · ${receipt.evidence}`,
          mimeType: 'application/json',
        }))
        return response(id, { resources })
      }
      case 'resources/read': {
        const denied = this.scope(auth, ['mcp.read'])
        if (denied) return denied
        const params = isObject(message.params) ? message.params : {}
        if (typeof params.uri !== 'string') return failure(id, -32602, 'resources/read requires a uri')
        const receipt = this.options.receipts.getByUri(params.uri, auth.principal)
        if (!receipt) return failure(id, -32002, 'Receipt resource not found in the authorized scope')
        return response(id, { contents: [{ uri: receipt.uri, mimeType: 'application/json', text: JSON.stringify(receipt, null, 2) }] })
      }
      case 'tools/call': {
        const params = isObject(message.params) ? message.params : {}
        const name = typeof params.name === 'string' ? params.name : ''
        const args = params.arguments === undefined ? {} : params.arguments
        if (!name || !isObject(args)) return failure(id, -32602, 'tools/call requires a tool name and object arguments')
        const tool = getPublicTool(name)
        const required: McpScope[] = tool && publicToolKind(name) === 'propose' ? ['mcp.read', 'mcp.propose'] : ['mcp.read']
        if (name === 'approve_action') required.push('mcp.approve')
        const denied = this.scope(auth, required)
        if (denied) return denied

        const key = this.requestKey(auth, id)
        if (this.inFlight.has(key)) return failure(id, -32602, 'A request with this id is already in flight')
        const controller = new AbortController()
        this.inFlight.set(key, controller)
        try {
          const called = await callTool({
            name,
            args,
            principal: auth.principal,
            bearer: auth.bearer,
            correlationId,
            receipts: this.options.receipts,
            signal: controller.signal,
            fetchImpl: this.options.fetchImpl,
            now: this.options.now,
          })
          if (called.error) {
            const data = { code: called.error.code, ...(isObject(called.error.data) ? called.error.data : {}) }
            return failure(id, called.error.jsonRpcCode, called.error.message, data)
          }
          const result = called.result!
          return response(id, {
            content: [{ type: 'text', text: JSON.stringify(result.data, null, 2) }],
            structuredContent: { data: result.data, receipt: result.receipt },
            _meta: { correlationId, receipt: result.receipt },
          })
        } finally {
          this.inFlight.delete(key)
        }
      }
      default:
        return failure(id, -32601, `Method not found: ${message.method}`)
    }
  }
}
