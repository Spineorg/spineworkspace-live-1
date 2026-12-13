import { spawn } from 'node:child_process'
import { once } from 'node:events'

/** Isolated local Chromium only. No user profile, browser connector or network proxy credentials. */
export async function openHeadlessFixture(binary: string, profileDirectory: string, url: string) {
  const child = spawn(binary, [
    '--headless', '--no-sandbox', '--disable-gpu', '--disable-dev-shm-usage', '--no-first-run', '--no-default-browser-check',
    '--disable-background-networking', '--disable-component-update', '--disable-extensions', '--disable-sync', '--no-pings',
    '--metrics-recording-only', '--remote-debugging-address=127.0.0.1', '--remote-debugging-port=0',
    '--proxy-server=http://127.0.0.1:9', '--proxy-bypass-list=127.0.0.1;localhost', `--user-data-dir=${profileDirectory}`, 'about:blank',
  ], { stdio: ['ignore', 'ignore', 'pipe'] })
  let socket: WebSocket | undefined
  const stop = async () => {
    socket?.close()
    if (child.exitCode === null && child.signalCode === null) {
      const exited = once(child, 'exit')
      child.kill('SIGTERM')
      const timeout = setTimeout(() => child.kill('SIGKILL'), 2000)
      await exited
      clearTimeout(timeout)
    }
  }
  try {
    const address = await new Promise<string>((resolve, reject) => {
      let output = ''
      const timeout = setTimeout(() => reject(new Error('fixture_chromium_start_timeout')), 10_000)
      const finish = (error?: Error, address?: string) => {
        clearTimeout(timeout)
        child.stderr.off('data', onData)
        if (error) reject(error)
        else resolve(address!)
      }
      const onData = (chunk: Buffer) => {
        output = `${output}${chunk.toString()}`.slice(-8192)
        const address = /DevTools listening on (ws:\/\/127\.0\.0\.1:[^\s]+)/.exec(output)?.[1]
        if (address) finish(undefined, address)
      }
      child.stderr.on('data', onData)
      child.once('error', () => finish(new Error('fixture_chromium_start_failed')))
      child.once('exit', () => finish(new Error('fixture_chromium_exited')))
    })
    socket = new WebSocket(address)
    await new Promise<void>((resolve, reject) => {
      const timeout = setTimeout(() => reject(new Error('fixture_cdp_connect_timeout')), 5000)
      socket!.addEventListener('open', () => { clearTimeout(timeout); resolve() }, { once: true })
      socket!.addEventListener('error', () => { clearTimeout(timeout); reject(new Error('fixture_cdp_unavailable')) }, { once: true })
    })
    let sequence = 0
    const pending = new Map<number, { resolve: (result: any) => void; reject: (error: Error) => void }>()
    const documentReady = new Set<string>()
    const navigationWaiters = new Map<string, () => void>()
    socket.addEventListener('message', event => {
      const message = JSON.parse(String(event.data))
      if (message.method === 'Page.lifecycleEvent' && message.params.name === 'DOMContentLoaded') {
        const navigation = `${message.sessionId}:${message.params.frameId}:${message.params.loaderId}`
        documentReady.add(navigation)
        navigationWaiters.get(navigation)?.()
      }
      if (!message.id) return
      const request = pending.get(message.id)
      if (!request) return
      pending.delete(message.id)
      if (message.error) request.reject(new Error(`fixture_cdp_error:${message.error.code}`, { cause: message.error }))
      else request.resolve(message.result)
    })
    const send = (method: string, params: Record<string, unknown> = {}, sessionId?: string) => new Promise<any>((resolve, reject) => {
      const id = ++sequence
      const timeout = setTimeout(() => { pending.delete(id); reject(new Error('fixture_cdp_request_timeout')) }, 5000)
      pending.set(id, { resolve: result => { clearTimeout(timeout); resolve(result) }, reject: error => { clearTimeout(timeout); reject(error) } })
      socket!.send(JSON.stringify({ id, method, params, ...(sessionId ? { sessionId } : {}) }))
    })
    const { targetId } = await send('Target.createTarget', { url: 'about:blank' })
    const { sessionId } = await send('Target.attachToTarget', { targetId, flatten: true })
    await send('Runtime.enable', {}, sessionId)
    await send('Page.enable', {}, sessionId)
    await send('Page.setLifecycleEventsEnabled', { enabled: true }, sessionId)
    const navigation = await send('Page.navigate', { url }, sessionId)
    if (navigation.errorText || !navigation.loaderId) throw new Error('fixture_browser_navigation_failed')
    const navigationKey = `${sessionId}:${navigation.frameId}:${navigation.loaderId}`
    // Page.navigate acknowledges the navigation before the response body is
    // necessarily parsed. Wait for this exact document, never about:blank or
    // an earlier frame, before allowing callers to inspect its DOM.
    if (!documentReady.has(navigationKey)) await new Promise<void>((resolve, reject) => {
      const timeout = setTimeout(() => {
        navigationWaiters.delete(navigationKey)
        reject(new Error('fixture_browser_document_ready_timeout'))
      }, 10_000)
      navigationWaiters.set(navigationKey, () => {
        clearTimeout(timeout)
        navigationWaiters.delete(navigationKey)
        resolve()
      })
    })
    const evaluate = async (expression: string) => {
      const result = await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true }, sessionId)
      if (result.exceptionDetails) throw new Error('fixture_browser_evaluation_failed', { cause: result.exceptionDetails })
      return result.result.value
    }
    return {
      close: stop,
      evaluate,
      async waitFor(expression: string) {
        const deadline = Date.now() + 10_000
        while (Date.now() < deadline) {
          if (await evaluate(expression)) return
          await new Promise(resolve => setTimeout(resolve, 50))
        }
        throw new Error('fixture_browser_condition_timeout')
      },
    }
  } catch (error) {
    await stop()
    throw error
  }
}
