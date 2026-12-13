import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { closeSync, openSync, readFileSync, unlinkSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { validateMapping } from './config.mjs';
import { verifyPushEvent } from './webhook.mjs';
import { MirrorQueue } from './queue.mjs';
import { mirrorEvent } from './worker.mjs';

export async function drainQueue(queue, mapping, options) {
  const path = join(queue.directory, 'worker.lock'); let lock;
  try { lock = openSync(path, 'wx', 0o600); } catch (error) { if (error.code === 'EEXIST') return { state: 'locked' }; throw error; }
  writeFileSync(lock, JSON.stringify({ pid: process.pid, at: new Date().toISOString() }));
  let completed = 0;
  try {
    for (let event = queue.next(); event; event = queue.next()) {
      try { const result = await mirrorEvent(mapping, event, options); queue.finish(event.deliveryId, result); completed++; }
      catch (error) { queue.finish(event.deliveryId, { state: 'held', reason: 'mirror_processing_failed' }, true); return { state: 'held', completed }; }
    }
    return { state: 'drained', completed };
  } finally { closeSync(lock); unlinkSync(path); }
}
export function createMirrorServer({ mapping, stateDirectory, secret, credentials, port = 8789, fixture }) {
  assert.equal(process.env.RUN_ONE_WAY_MIRROR, '1', 'mirror_activation_required');
  const m = validateMapping(mapping);
  assert(typeof secret === 'string' && secret.length >= 32, 'webhook_secret_required');
  assert(fixture?.localOnly === true || (credentials?.githubToken && credentials?.bitbucketToken && credentials?.bitbucketUsername), 'mirror_credentials_required');
  assert(Number.isInteger(port) && ((fixture?.localOnly === true && port === 0) || (port >= 1024 && port <= 65535)), 'mirror_port_rejected');
  const queue = new MirrorQueue(stateDirectory, m);
  let active;
  const drain = () => { active ??= drainQueue(queue, m, { credentials, fixture }).finally(() => { active = undefined; }); return active; };
  const server = createServer(async (req, res) => {
    if (req.method !== 'POST' || req.url !== '/events/github') { res.writeHead(404).end(); return; }
    try {
      const chunks = []; let size = 0;
      for await (const chunk of req) { size += chunk.length; assert(size <= 256 * 1024, 'webhook_body_size_rejected'); chunks.push(chunk); }
      const event = verifyPushEvent(Buffer.concat(chunks), req.headers, secret, m);
      let result;
      try { result = queue.enqueue(event); }
      catch { res.writeHead(503, { 'content-type': 'application/json', 'retry-after': '30' }).end(JSON.stringify({ state: 'queue_unavailable' })); return; }
      res.writeHead(202, { 'content-type': 'application/json' }).end(JSON.stringify(result));
      void drain().catch(() => console.error('mirror_worker_held; inspect private queue and lock state'));
    } catch { res.writeHead(400, { 'content-type': 'application/json' }).end(JSON.stringify({ state: 'rejected' })); }
  });
  server.requestTimeout = 15000; server.headersTimeout = 10000;
  // Owner must supply an authenticated TLS ingress to this loopback-only listener.
  server.listen(port, '127.0.0.1', () => { void drain().catch(() => console.error('mirror_startup_held; inspect private queue and lock state')); });
  server.shutdown = async () => { await new Promise(resolveClosed => server.close(resolveClosed)); if (active) await active; };
  return server;
}
if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const mappingPath = process.env.SPINE_MIRROR_MAPPING_FILE;
  assert(mappingPath && process.env.SPINE_MIRROR_STATE_DIRECTORY, 'mapping_and_durable_state_paths_required');
  const server = createMirrorServer({ mapping: JSON.parse(readFileSync(mappingPath, 'utf8')), stateDirectory: process.env.SPINE_MIRROR_STATE_DIRECTORY,
    secret: process.env.GITHUB_MIRROR_WEBHOOK_SECRET, port: Number(process.env.SPINE_MIRROR_PORT ?? 8789),
    credentials: { githubToken: process.env.GITHUB_SOURCE_READ_TOKEN, bitbucketToken: process.env.BITBUCKET_MIRROR_WRITE_TOKEN, bitbucketUsername: process.env.BITBUCKET_MIRROR_USERNAME } });
  let stopping = false;
  for (const signal of ['SIGTERM', 'SIGINT']) process.on(signal, () => { if (!stopping) { stopping = true; void server.shutdown().then(() => process.exit(0), () => process.exit(1)); } });
}
