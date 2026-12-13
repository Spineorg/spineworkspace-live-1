import { spawn } from 'node:child_process'
import { readFile, readdir } from 'node:fs/promises'

const delay = (milliseconds: number) => new Promise(resolve => setTimeout(resolve, milliseconds))

/** Only inspect the new Linux process group created by this fixture. Zombies
 * cannot write files; Node reaps the direct child via its close event below. */
export async function activeFixtureGroup(processGroup: number): Promise<number[]> {
  const entries = await readdir('/proc')
  const members = await Promise.all(entries.filter(name => /^\d+$/.test(name)).map(async name => {
    try {
      const stat = await readFile(`/proc/${name}/stat`, 'utf8')
      const fields = stat.slice(stat.lastIndexOf(')') + 2).split(' ')
      return Number(fields[2]) === processGroup && !['Z', 'X'].includes(fields[0]) ? Number(name) : null
    } catch (error) {
      if (['ENOENT', 'ESRCH'].includes((error as NodeJS.ErrnoException).code ?? '')) return null
      throw error
    }
  }))
  return members.filter((pid): pid is number => pid !== null)
}

/** Each fixture owns a distinct process group. Never signal a browser found
 * through a global name, shared profile, port or inherited process group. */
export function spawnOwnedFixtureProcess(binary: string, args: string[]) {
  if (process.platform !== 'linux') throw new Error('fixture_linux_process_group_required')
  const child = spawn(binary, args, { detached: true, stdio: ['ignore', 'ignore', 'pipe'] })
  const closed = new Promise<void>(resolve => child.once('close', () => resolve()))
  let stopPromise: Promise<{ forced: boolean }> | undefined
  const stop = () => stopPromise ??= (async () => {
    const group = child.pid
    if (!group) { await closed; return { forced: false } }
    const signal = (value: NodeJS.Signals) => {
      try { process.kill(-group, value) }
      catch (error) { if ((error as NodeJS.ErrnoException).code !== 'ESRCH') throw error }
    }
    const waitForGroup = async (milliseconds: number) => {
      const deadline = Date.now() + milliseconds
      do {
        if ((await activeFixtureGroup(group)).length === 0) return true
        await delay(25)
      } while (Date.now() < deadline)
      return false
    }
    signal('SIGTERM')
    let forced = false
    if (!await waitForGroup(2_000)) {
      forced = true
      signal('SIGKILL')
      if (!await waitForGroup(2_000)) throw new Error('fixture_owned_process_group_stop_timeout')
    }
    // exit alone does not mean inherited pipes are closed or the direct child
    // is reaped. No caller may remove the profile until close also completes.
    let timeout: ReturnType<typeof setTimeout> | undefined
    try {
      await Promise.race([closed, new Promise<never>((_, reject) => {
        timeout = setTimeout(() => reject(new Error('fixture_owned_process_close_timeout')), 2_000)
      })])
    } finally { clearTimeout(timeout) }
    return { forced }
  })()
  return { child, stop }
}
