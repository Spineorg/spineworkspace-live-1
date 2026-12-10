import { createHash } from 'node:crypto'
import type { McpPrincipal } from './auth'
import { getPublicTool, publicToolKind } from './registry'
import { developmentSample } from './samples'
import { findCredentialField, stableStringify, validateToolArguments } from './validation'
import type { InvocationReceipt, InvocationReceiptStore, ReceiptState } from './receipts'

export type McpToolError = {
  code: string
  message: string
  jsonRpcCode: number
  data?: unknown
}

export type McpResponse = {
  result?: { data: unknown; receipt: InvocationReceipt }
  error?: McpToolError
}

export type CallToolOptions = {
  name: string
  args: Record<string, unknown>
  principal: McpPrincipal
  bearer: string | null
  correlationId: string
  receipts: InvocationReceiptStore
  signal?: AbortSignal
  fetchImpl?: typeof fetch
  now?: () => Date
}

const isRecord = (value: unknown): value is Record<string, unknown> => Boolean(value) && typeof value === 'object' && !Array.isArray(value)
const nowFor = (options: CallToolOptions) => options.now?.() ?? new Date()

function planHashFor(tool: string, principal: McpPrincipal, args: Record<string, unknown>) {
  const identity = {
    profile: principal.profile,
    tenantId: principal.tenantId,
    workspaceId: principal.workspaceId,
    subjectType: principal.subjectType,
    subjectId: principal.subjectId,
  }
  const digest = createHash('sha256').update(stableStringify({ tool, identity, args })).digest('hex')
  return `sha256:${digest}`
}

function proposal(tool: string, principal: McpPrincipal, args: Record<string, unknown>, planHash: string) {
  return {
    state: 'approval_required',
    evidence: 'development_proposal_only',
    execution_plan_ref: planHash,
    planHash,
    dispatched: false,
    execution: { state: 'not_permitted', planHash },
    readback: { state: 'not_observed' },
    reconciled: false,
    fortressAudit: 'not_observed',
    proposal: {
      tool,
      tenantId: principal.tenantId,
      workspaceId: principal.workspaceId,
      subjectType: principal.subjectType,
      subjectId: principal.subjectId,
      arguments: args,
    },
  }
}

function gatewayBaseUrl() {
  const configured = process.env.SPINE_GATEWAY_URL?.trim()
  if (!configured) return null
  const url = new URL(configured)
  if (url.username || url.password || url.search || url.hash) throw new Error('SPINE_GATEWAY_URL must not contain credentials, query parameters, or fragments')
  if (process.env.NODE_ENV === 'production' && url.protocol !== 'https:') throw new Error('SPINE_GATEWAY_URL must use HTTPS in production')
  return configured.replace(/\/$/, '')
}

async function callGateway(options: CallToolOptions, baseUrl: string) {
  const controller = new AbortController()
  const timeoutMs = Number(process.env.MCP_GATEWAY_TIMEOUT_MS || 10_000)
  const timeout = setTimeout(() => controller.abort(new Error('gateway_timeout')), timeoutMs)
  const abort = () => controller.abort(options.signal?.reason)
  if (options.signal?.aborted) abort()
  else options.signal?.addEventListener('abort', abort, { once: true })
  try {
    const headers: Record<string, string> = {
      accept: 'application/json',
      'content-type': 'application/json',
      'x-correlation-id': options.correlationId,
    }
    if (options.bearer) headers.authorization = `Bearer ${options.bearer}`
    const response = await (options.fetchImpl ?? fetch)(`${baseUrl}/api/v1/spine-network/tools/${encodeURIComponent(options.name)}`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ arguments: options.args }),
      signal: controller.signal,
    })
    const text = await response.text()
    if (text.length > 1_000_000) throw new Error('gateway_response_too_large')
    let payload: unknown
    try {
      payload = text ? JSON.parse(text) : {}
    } catch {
      throw new Error('gateway_invalid_json')
    }
    if (!response.ok) {
      const error = new Error('gateway_rejected') as Error & { status?: number }
      error.status = response.status
      throw error
    }
    return isRecord(payload) ? payload : { value: payload }
  } finally {
    clearTimeout(timeout)
    options.signal?.removeEventListener('abort', abort)
  }
}

function gatewayReceiptUpdate(payload: Record<string, unknown>, kind: 'read' | 'propose') {
  const execution = isRecord(payload.execution) ? payload.execution : {}
  const readback = isRecord(payload.readback) ? payload.readback : {}
  const reportedState = typeof payload.state === 'string' ? payload.state : 'completed'
  const allowedStates: ReceiptState[] = ['completed', 'approval_required', 'approved_not_executed']
  return {
    state: (kind === 'read' ? 'completed' : allowedStates.includes(reportedState as ReceiptState) ? reportedState : 'completed') as ReceiptState,
    evidence: 'gateway_response' as const,
    planHash: typeof payload.planHash === 'string' ? payload.planHash : typeof payload.execution_plan_ref === 'string' ? payload.execution_plan_ref : null,
    dispatched: payload.dispatched === true || execution.dispatched === true,
    executionState: kind === 'read' ? 'not_requested' : typeof execution.state === 'string' ? execution.state : 'not_reported',
    readbackState: typeof readback.state === 'string' ? readback.state : 'not_observed',
  }
}

export async function callTool(options: CallToolOptions): Promise<McpResponse> {
  const { name, args, principal, receipts } = options
  const tool = getPublicTool(name)
  if (!tool) return { error: { code: 'tool_not_found', message: `Unknown public MCP tool: ${name}`, jsonRpcCode: -32602 } }
  const validationErrors = validateToolArguments(tool, args)
  if (validationErrors.length) {
    return { error: { code: 'invalid_params', message: 'Tool arguments do not match the public contract.', jsonRpcCode: -32602, data: { violations: validationErrors } } }
  }
  const credentialField = findCredentialField(args)
  if (credentialField) {
    return { error: { code: 'credential_fields_forbidden', message: 'Credentials must not be sent through MCP tool arguments.', jsonRpcCode: -32602, data: { field: credentialField } } }
  }
  if (Buffer.byteLength(stableStringify(args)) > 65_536) {
    return { error: { code: 'arguments_too_large', message: 'Tool arguments exceed the 64 KiB limit.', jsonRpcCode: -32602 } }
  }
  if (name === 'approve_action' && !String(args.review_notes ?? '').trim()) {
    return { error: { code: 'audit_reason_required', message: 'A nonempty review_notes audit reason is mandatory before approval.', jsonRpcCode: -32602, data: { planHash: null, dispatched: false } } }
  }
  if (options.signal?.aborted) return { error: { code: 'request_cancelled', message: 'The MCP request was cancelled.', jsonRpcCode: -32800 } }

  const receipt = receipts.start(name, principal, options.correlationId, nowFor(options))
  const fail = (code: string, message: string, jsonRpcCode = -32000, data?: unknown): McpResponse => {
    const failed = receipts.finish(receipt.receiptId, { state: options.signal?.aborted ? 'cancelled' : 'failed', error: code }, nowFor(options))
    return { error: { code, message, jsonRpcCode, data: { ...(isRecord(data) ? data : {}), receipt: failed } } }
  }

  try {
    const baseUrl = gatewayBaseUrl()
    if (baseUrl) {
      const payload = await callGateway(options, baseUrl)
      const finished = receipts.finish(receipt.receiptId, gatewayReceiptUpdate(payload, publicToolKind(name)), nowFor(options))
      return { result: { data: payload, receipt: finished } }
    }

    if (process.env.NODE_ENV === 'production' || process.env.MCP_SAMPLE_DATA !== '1') {
      return fail('gateway_not_configured', 'SPINE_GATEWAY_URL is required; production sample fallback is disabled.', -32003)
    }

    if (publicToolKind(name) === 'propose') {
      const planHash = planHashFor(name, principal, args)
      if (name === 'approve_action') {
        const source = receipts.findPlan(String(args.execution_plan_ref), principal)
        if (!source || source.state !== 'approval_required') {
          return fail('plan_not_found', 'An in-scope immutable proposal awaiting approval is required.', -32602)
        }
        const data = {
          state: 'approved_not_executed',
          evidence: 'development_approval_only',
          planHash,
          approvedPlanHash: source.planHash,
          approval: { state: 'recorded_in_development', reviewNoteProvided: true, actor: `${principal.subjectType}:${principal.subjectId}` },
          dispatched: false,
          execution: { state: 'not_permitted' },
          readback: { state: 'not_observed' },
          reconciled: false,
          fortressAudit: 'not_observed',
        }
        const finished = receipts.finish(receipt.receiptId, { state: 'approved_not_executed', evidence: 'sample', planHash, dispatched: false, executionState: 'not_permitted' }, nowFor(options))
        return { result: { data, receipt: finished } }
      }
      const data = proposal(name, principal, args, planHash)
      const finished = receipts.finish(receipt.receiptId, { state: 'approval_required', evidence: 'sample', planHash, dispatched: false, executionState: 'not_permitted' }, nowFor(options))
      return { result: { data, receipt: finished } }
    }

    const data = developmentSample(name, args, principal)
    const finished = receipts.finish(receipt.receiptId, { state: 'completed', evidence: 'sample' }, nowFor(options))
    return { result: { data, receipt: finished } }
  } catch (error) {
    if (options.signal?.aborted) return fail('request_cancelled', 'The MCP request was cancelled.', -32800)
    const message = error instanceof Error ? error.message : 'gateway_unavailable'
    if (message === 'gateway_rejected') {
      return fail('gateway_rejected', 'The Gateway rejected the tool invocation.', -32000, { upstreamStatus: (error as Error & { status?: number }).status })
    }
    if (message.startsWith('SPINE_GATEWAY_URL')) return fail('gateway_configuration_invalid', message, -32003)
    return fail('gateway_unavailable', 'The Gateway could not complete the tool invocation.', -32003, { reason: message })
  }
}
