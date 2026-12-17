import test from 'node:test'
import assert from 'node:assert/strict'
import { validateEstate } from '../tools/infra-estate.mjs'

test('infrastructure estate covers every application, portable surface and service', () => {
  const { errors, summary } = validateEstate()
  assert.deepEqual(errors, [])
  assert.equal(summary.applications, 4)
  assert.equal(summary.portableSurfaces, 1)
  assert.equal(summary.supplementaryApps, 5)
  assert.equal(summary.services, 47)
  assert.equal(summary.repositories, 3)
  assert(summary.workerConfigured >= 10, 'gateway plus configured service workers')
  assert(summary.adaptersRequired >= 7, 'services that still need a Workers adapter')
})

test('estate never presents declaration as observation', () => {
  const { errors } = validateEstate()
  assert.deepEqual(errors, [])
})
