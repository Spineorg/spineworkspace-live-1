// Explicit owner recovery: service stopped, reviewed held delivery and exact SHA.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { MirrorQueue } from './queue.mjs';
assert.equal(process.env.RUN_ONE_WAY_MIRROR, '1', 'mirror_activation_required');
assert(process.env.SPINE_MIRROR_MAPPING_FILE && process.env.SPINE_MIRROR_STATE_DIRECTORY, 'mapping_and_durable_state_paths_required');
const mapping = JSON.parse(readFileSync(process.env.SPINE_MIRROR_MAPPING_FILE, 'utf8'));
const queue = new MirrorQueue(process.env.SPINE_MIRROR_STATE_DIRECTORY, mapping);
const event = queue.retryHeld(process.env.MIRROR_RETRY_DELIVERY, process.env.MIRROR_RETRY_EXPECTED_SHA, process.env.MIRROR_RETRY_REVIEW_REFERENCE);
console.log(JSON.stringify({ state: event.status, deliveryId: event.deliveryId, sha: event.after, attempts: event.attempts }));
