import test from 'node:test'
import assert from 'node:assert/strict'
import { access, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { activeFixtureGroup, spawnOwnedFixtureProcess } from './helpers/owned-process'

test('fixture shutdown waits for descendant profile writers and leaves unrelated owned groups running', { skip: process.platform !== 'linux', timeout: 15_000 }, async t => {
  const directory = await mkdtemp(join(tmpdir(), 'fixture-process-lifecycle-'))
  const profile = join(directory, 'profile-marker')
  const ready = join(directory, 'writer-ready')
  const childScript = join(directory, 'writer.cjs')
  const parentScript = join(directory, 'parent.cjs')
  await writeFile(childScript, `const fs = require('node:fs'); process.on('SIGTERM', () => {}); fs.writeFileSync(process.argv[3], String(process.pid)); setInterval(() => fs.writeFileSync(process.argv[2], String(Date.now())), 5);`)
  await writeFile(parentScript, `const { spawn } = require('node:child_process'); spawn(process.execPath, [process.argv[2], process.argv[3], process.argv[4]], { stdio: 'ignore' }); process.on('SIGTERM', () => process.exit(0)); setInterval(() => {}, 100);`)
  const writer = spawnOwnedFixtureProcess(process.execPath, [parentScript, childScript, profile, ready])
  const unrelated = spawnOwnedFixtureProcess(process.execPath, ['-e', 'setInterval(() => {}, 100)'])
  t.after(async () => { await writer.stop(); await unrelated.stop(); await rm(directory, { recursive: true, force: true }) })
  const deadline = Date.now() + 5_000
  while (Date.now() < deadline) {
    if (await access(profile).then(() => true, () => false)) break
    await new Promise(resolve => setTimeout(resolve, 20))
  }
  const descendant = Number(await readFile(ready, 'utf8'))
  assert((await activeFixtureGroup(writer.child.pid!)).includes(descendant))
  const firstStop = writer.stop()
  assert.equal(writer.stop(), firstStop, 'concurrent cleanup callers share the same lifecycle')
  assert.deepEqual(await firstStop, { forced: true }, 'the deliberately SIGTERM-resistant descendant requires bounded escalation')
  assert.deepEqual(await activeFixtureGroup(writer.child.pid!), [])
  assert((await activeFixtureGroup(unrelated.child.pid!)).includes(unrelated.child.pid!))
  assert.notEqual(writer.child.exitCode ?? writer.child.signalCode, null, 'direct child was reaped before cleanup returns')
  await rm(profile)
  await new Promise(resolve => setTimeout(resolve, 100))
  await assert.rejects(access(profile), { code: 'ENOENT' }, 'no descendant may recreate profile data after shutdown')
})
