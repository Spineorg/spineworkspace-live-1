export type EvidenceLevel = 'declared' | 'observed' | 'executed' | 'reconciled' | 'unavailable'
export type Observation = {
  source: string
  evidence: EvidenceLevel
  observedAt: string | null
  latencyMs: number | null
  correlationId: string
}

export function observation(source: string, evidence: EvidenceLevel, correlationId: string, latencyMs: number | null = null): Observation {
  return { source, evidence, observedAt: evidence === 'declared' || evidence === 'unavailable' ? null : new Date().toISOString(), latencyMs, correlationId }
}

export function health(observation: Observation, maxAgeMs = 60_000) {
  if (!observation.observedAt) return { state: 'not_observed', healthy: false, reason: 'observation_required' }
  const age = Date.now() - new Date(observation.observedAt).getTime()
  if (age > maxAgeMs) return { state: 'stale', healthy: false, reason: 'observation_expired', ageMs: age }
  return { state: 'observed', healthy: true, reason: null, ageMs: age }
}

export function executionTrace(planHash: string, correlationId: string, stage: 'proposal' | 'approval' | 'executing' | 'readback' | 'reconciled') {
  const steps = ['identity', 'one_access', 'proposal', 'approval', 'hermes_dispatch', 'provider_readback', 'spine_reconciled']
  const current = stage === 'executing' ? steps.indexOf('hermes_dispatch') : steps.indexOf(stage)
  return {
    planHash,
    correlationId,
    stage,
    steps: steps.map((name, index) => ({ name, state: index < current ? 'complete' : index === current ? 'current' : 'not_observed' })),
  }
}
