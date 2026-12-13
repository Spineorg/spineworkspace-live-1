/** Node 22-only synthetic fixture store. Never imported by a Worker entrypoint.
 * Serializes adapters in this process by absolute path, writes a private temp
 * file, fsyncs its contents, then atomically renames the complete snapshot.
 * This proves process-restart persistence, not multi-process or power-loss HA.
 * A production store must supply its own isolated durable transaction adapter.
 */
import { mkdir, open, readFile, rename, rm } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { randomUUID } from "node:crypto";
import { emptyKnowledgeSnapshot, latestRecords, parseKnowledgeSnapshot } from "../../services/knowledge/src/sync/contracts.ts";

const locks = new Map();
async function isolated(path, action) {
  const previous = locks.get(path) ?? Promise.resolve();
  let release;
  const current = new Promise(resolveGate => { release = resolveGate; });
  locks.set(path, current);
  await previous;
  try { return await action(); }
  finally { release(); if (locks.get(path) === current) locks.delete(path); }
}
export class JsonFixtureKnowledgeStore {
  #path;
  #options;
  constructor(path, options = {}) { this.#path = resolve(path); this.#options = options; }
  async #read() {
    try { return parseKnowledgeSnapshot(JSON.parse(await readFile(this.#path, "utf8"))); }
    catch (error) {
      if (error?.code === "ENOENT") return emptyKnowledgeSnapshot();
      throw error;
    }
  }
  async transaction(work) {
    return isolated(this.#path, async () => {
      const transaction = { state: structuredClone(await this.#read()) };
      const result = await work(transaction);
      const next = parseKnowledgeSnapshot(transaction.state);
      await mkdir(dirname(this.#path), { recursive: true });
      const temporary = `${this.#path}.${randomUUID()}.tmp`;
      try {
        const file = await open(temporary, "wx", 0o600);
        try { await file.writeFile(`${JSON.stringify(next)}\n`, "utf8"); await file.sync(); }
        finally { await file.close(); }
        await this.#options.faultBeforeCommit?.();
        await rename(temporary, this.#path);
      } finally {
        await rm(temporary, { force: true });
      }
      return result;
    });
  }
  async listLatest(scope) {
    return isolated(this.#path, async () => latestRecords(await this.#read(), scope));
  }
  async snapshot() { return isolated(this.#path, () => this.#read()); }
}
