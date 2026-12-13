import assert from 'node:assert/strict';
import { closeSync, existsSync, fsyncSync, mkdirSync, openSync, readFileSync, renameSync, unlinkSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { randomUUID } from 'node:crypto';
import { mappingFingerprint, SHA } from './config.mjs';

export class MirrorQueue {
  constructor(directory, mapping) {
    this.directory = resolve(directory); this.fingerprint = mappingFingerprint(mapping);
    mkdirSync(this.directory, { recursive: true, mode: 0o700 });
    this.file = join(this.directory, 'queue.json'); this.lock = join(this.directory, 'queue.lock');
  }
  transaction(change) {
    // Never steal a stale lock: owner recovery must prove the old process stopped.
    const lock = openSync(this.lock, 'wx', 0o600);
    try {
      writeFileSync(lock, JSON.stringify({ pid: process.pid, at: new Date().toISOString() })); fsyncSync(lock);
      const state = existsSync(this.file) ? JSON.parse(readFileSync(this.file, 'utf8')) : { version: 1, mappingFingerprint: this.fingerprint, deliveries: [] };
      assert.equal(state.version, 1, 'queue_version_rejected');
      assert.equal(state.mappingFingerprint, this.fingerprint, 'queue_mapping_changed');
      assert(Array.isArray(state.deliveries), 'queue_corrupt');
      const seen = new Set();
      for (const e of state.deliveries) {
        assert(typeof e.deliveryId === 'string' && !seen.has(e.deliveryId), 'queue_duplicate_delivery'); seen.add(e.deliveryId);
        assert(SHA.test(e.after) && /^[a-f0-9]{64}$/.test(e.payloadHash) && ['queued', 'complete', 'held'].includes(e.status), 'queue_corrupt');
      }
      const result = change(state);
      const temp = `${this.file}.${randomUUID()}.tmp`; const fd = openSync(temp, 'wx', 0o600);
      try { writeFileSync(fd, `${JSON.stringify(state, null, 2)}\n`); fsyncSync(fd); } finally { closeSync(fd); }
      renameSync(temp, this.file); const directory = openSync(this.directory, 'r'); try { fsyncSync(directory); } finally { closeSync(directory); }
      return structuredClone(result);
    } finally { closeSync(lock); unlinkSync(this.lock); }
  }
  enqueue(event) {
    return this.transaction(state => {
      const previous = state.deliveries.find(e => e.deliveryId === event.deliveryId);
      if (previous) { assert.equal(previous.payloadHash, event.payloadHash, 'delivery_payload_conflict'); return { duplicate: true, status: previous.status }; }
      assert(state.deliveries.length < 10000, 'queue_capacity_reached');
      state.deliveries.push({ ...event, status: 'queued', attempts: 0, receivedAt: new Date().toISOString() });
      return { duplicate: false, status: 'queued' };
    });
  }
  retryHeld(id, expectedAfter, reviewReference) {
    assert(!existsSync(join(this.directory, 'worker.lock')), 'worker_must_be_stopped');
    assert(typeof reviewReference === 'string' && reviewReference.trim().length >= 8, 'owner_retry_review_required');
    return this.transaction(state => {
      const e = state.deliveries.find(item => item.deliveryId === id);
      assert(e && e.status === 'held' && e.after === expectedAfter, 'held_delivery_sha_mismatch');
      e.recoveryReviews ??= []; e.recoveryReviews.push({ reviewReference, previousResult: e.result, at: new Date().toISOString() });
      e.status = 'queued'; delete e.result; delete e.completedAt; return e;
    });
  }
  next() { return this.transaction(state => state.deliveries.find(e => e.status === 'queued') ?? null); }
  finish(id, result, failed = false) {
    return this.transaction(state => {
      const e = state.deliveries.find(item => item.deliveryId === id); assert(e, 'delivery_missing');
      e.attempts++; e.status = failed ? 'held' : 'complete'; e.result = result; e.completedAt = new Date().toISOString(); return e;
    });
  }
}
