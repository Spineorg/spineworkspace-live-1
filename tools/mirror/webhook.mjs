import assert from 'node:assert/strict';
import { createHmac, timingSafeEqual } from 'node:crypto';
import { SHA, SOURCE, digest, validateMapping } from './config.mjs';
export function verifyPushEvent(raw, headers, secret, mapping) {
  const m = validateMapping(mapping);
  assert(Buffer.isBuffer(raw) && raw.length > 0 && raw.length <= 256 * 1024, 'webhook_body_size_rejected');
  assert(typeof secret === 'string' && secret.length >= 32, 'webhook_secret_required');
  const signature = headers['x-hub-signature-256'];
  assert(typeof signature === 'string' && /^sha256=[a-f0-9]{64}$/.test(signature), 'webhook_signature_required');
  const expected = `sha256=${createHmac('sha256', secret).update(raw).digest('hex')}`;
  assert(timingSafeEqual(Buffer.from(signature), Buffer.from(expected)), 'webhook_signature_invalid');
  assert.equal(headers['x-github-event'], 'push', 'only_push_events_allowed');
  const deliveryId = headers['x-github-delivery'];
  assert(typeof deliveryId === 'string' && /^[a-zA-Z0-9-]{8,96}$/.test(deliveryId), 'delivery_id_rejected');
  const event = JSON.parse(raw.toString('utf8'));
  assert.equal(event.repository?.id, SOURCE.id, 'webhook_repository_id_rejected');
  assert.equal(event.repository?.full_name, SOURCE.fullName, 'webhook_repository_rejected');
  assert.equal(event.repository?.private, true, 'private_source_required');
  assert(m.refs.includes(event.ref), 'event_ref_not_allowlisted');
  assert.equal(event.deleted, false, 'deletions_rejected');
  assert.equal(event.forced, false, 'force_push_rejected');
  assert.match(event.before ?? '', SHA, 'before_sha_rejected');
  assert.match(event.after ?? '', SHA, 'after_sha_rejected');
  assert.notEqual(event.after, '0'.repeat(40), 'deletions_rejected');
  return { deliveryId, payloadHash: digest(raw), ref: event.ref, before: event.before, after: event.after };
}
