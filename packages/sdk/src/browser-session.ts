/** Public browser coordination only. Credentials never cross this message boundary. */
export const SESSION_BRIDGE_REQUEST = "spine:session-request:v1";
export const SESSION_BRIDGE_RESPONSE = "spine:session-response:v1";
export const SESSION_BRIDGE_ENDED = "spine:session-ended:v1";
export interface BrowserSessionScope { userId: string; tenantId: string; workspaceId: string }
export type SessionBridgeAction = "status" | "renew" | "logout" | "cancel";
export interface SessionBridgeRequest { type: typeof SESSION_BRIDGE_REQUEST; id: string; action: SessionBridgeAction; scope: BrowserSessionScope }
export interface SessionBridgeResponse {
  type: typeof SESSION_BRIDGE_RESPONSE;
  id: string;
  status: "current" | "renewed" | "signed-out" | "sign-in-required" | "unavailable";
  scope: BrowserSessionScope;
  expiresAt?: number;
}
const record = (value: unknown): value is Record<string, unknown> => Boolean(value) && typeof value === "object" && !Array.isArray(value);
const identifier = (value: unknown): value is string => typeof value === "string" && value.length > 0 && value.length <= 200 && value.trim() === value && ![...value].some(char => char.charCodeAt(0) < 32 || char.charCodeAt(0) === 127);
export function isBrowserSessionScope(value: unknown): value is BrowserSessionScope {
  return record(value) && Object.keys(value).length === 3 && identifier(value.userId) && identifier(value.tenantId) && identifier(value.workspaceId);
}
export function sameBrowserSessionScope(left: BrowserSessionScope, right: BrowserSessionScope): boolean {
  return left.userId === right.userId && left.tenantId === right.tenantId && left.workspaceId === right.workspaceId;
}
export function isSessionBridgeRequest(value: unknown): value is SessionBridgeRequest {
  return record(value) && Object.keys(value).length === 4 && value.type === SESSION_BRIDGE_REQUEST
    && typeof value.id === "string" && /^[A-Za-z0-9_-]{1,80}$/.test(value.id)
    && ["status", "renew", "logout", "cancel"].includes(String(value.action)) && isBrowserSessionScope(value.scope);
}
export function isSessionBridgeResponse(value: unknown): value is SessionBridgeResponse {
  if (!record(value) || Object.keys(value).some(key => !["type", "id", "status", "scope", "expiresAt"].includes(key))
    || value.type !== SESSION_BRIDGE_RESPONSE || typeof value.id !== "string" || !/^[A-Za-z0-9_-]{1,80}$/.test(value.id)
    || !["current", "renewed", "signed-out", "sign-in-required", "unavailable"].includes(String(value.status)) || !isBrowserSessionScope(value.scope)) return false;
  return value.status === "current" || value.status === "renewed"
    ? Number.isSafeInteger(value.expiresAt) && Number(value.expiresAt) > 0
    : value.expiresAt === undefined;
}

export interface BrowserSessionBridge {
  status(): Promise<SessionBridgeResponse>;
  renew(signal: AbortSignal): Promise<number>;
  logout(): Promise<void>;
  close(): void;
}

/** Connect to an explicitly configured auth owner. Never transports a credential. */
export function createBrowserSessionBridge(input: {
  ownerOrigin: string; scope: BrowserSessionScope; onSessionEnded?: () => void;
}): BrowserSessionBridge {
  const owner = new URL(input.ownerOrigin);
  const local = ["localhost", "127.0.0.1", "[::1]"].includes(owner.hostname);
  if (owner.username || owner.password || owner.search || owner.hash || owner.pathname !== "/"
    || (owner.protocol !== "https:" && !(local && owner.protocol === "http:")) || !isBrowserSessionScope(input.scope)) {
    throw new Error("invalid_session_owner");
  }
  const iframe = document.createElement("iframe");
  iframe.src = new URL("/auth/session-bridge", owner).href;
  iframe.hidden = true;
  iframe.title = "Session renewal";
  iframe.setAttribute("aria-hidden", "true");
  iframe.setAttribute("sandbox", "allow-scripts allow-same-origin");
  iframe.referrerPolicy = "origin";
  let closed = false;
  const pending = new Map<string, { action: SessionBridgeAction; resolve(value: SessionBridgeResponse): void; reject(error: Error): void; dispose(): void }>();
  const post = (request: SessionBridgeRequest) => iframe.contentWindow?.postMessage(request, owner.origin);
  const receive = (event: MessageEvent<unknown>) => {
    if (closed || event.source !== iframe.contentWindow || event.origin !== owner.origin) return;
    if (record(event.data) && event.data.type === SESSION_BRIDGE_ENDED && Object.keys(event.data).length === 1) {
      for (const [id, request] of pending) if (request.action !== "logout") {
        request.dispose(); pending.delete(id); request.reject(new SessionRenewalError("sign-in-required"));
      }
      input.onSessionEnded?.();
      return;
    }
    if (!isSessionBridgeResponse(event.data) || !sameBrowserSessionScope(input.scope, event.data.scope)) return;
    const request = pending.get(event.data.id);
    if (!request) return;
    const expected = { status: "current", renew: "renewed", logout: "signed-out", cancel: "unavailable" }[request.action];
    if (![expected, "sign-in-required", "unavailable"].includes(event.data.status)) return;
    request.dispose(); pending.delete(event.data.id); request.resolve(event.data);
  };
  const request = (action: SessionBridgeAction, signal?: AbortSignal, handshake = false): Promise<SessionBridgeResponse> => {
    if (closed || signal?.aborted) return Promise.reject(new SessionRenewalError("sign-in-required"));
    const id = crypto.randomUUID();
    const message: SessionBridgeRequest = { type: SESSION_BRIDGE_REQUEST, id, action, scope: input.scope };
    return new Promise((resolve, reject) => {
      let interval: ReturnType<typeof setInterval> | undefined;
      const abort = () => {
        post({ ...message, action: "cancel" });
        const waiting = pending.get(id); waiting?.dispose(); pending.delete(id);
        reject(new DOMException("Aborted", "AbortError"));
      };
      const timeout = setTimeout(() => {
        post({ ...message, action: "cancel" });
        const waiting = pending.get(id); waiting?.dispose(); pending.delete(id);
        reject(new SessionRenewalError("unavailable"));
      }, handshake ? 8_000 : 20_000);
      pending.set(id, { action, resolve, reject, dispose: () => {
        clearTimeout(timeout); if (interval !== undefined) clearInterval(interval);
        signal?.removeEventListener("abort", abort);
      } });
      signal?.addEventListener("abort", abort, { once: true });
      // Only the idempotent status handshake is repeated while the frame loads.
      if (handshake) interval = setInterval(() => post(message), 200);
      post(message);
    });
  };
  window.addEventListener("message", receive);
  document.body.appendChild(iframe);
  const ready = request("status", undefined, true);
  void ready.catch(() => {});
  return {
    status: () => ready,
    renew: async signal => {
      await ready;
      if (signal.aborted) throw new DOMException("Aborted", "AbortError");
      const response = await request("renew", signal);
      if (response.status !== "renewed") throw new SessionRenewalError(response.status === "sign-in-required" ? "sign-in-required" : "unavailable");
      return response.expiresAt!;
    },
    logout: async () => {
      await ready;
      const response = await request("logout");
      if (response.status !== "signed-out") throw new SessionRenewalError(response.status === "sign-in-required" ? "sign-in-required" : "unavailable");
    },
    close: () => {
      if (closed) return;
      for (const [id, waiting] of pending) {
        post({ type: SESSION_BRIDGE_REQUEST, id, action: "cancel", scope: input.scope });
        waiting.dispose(); waiting.reject(new SessionRenewalError("unavailable"));
      }
      pending.clear(); closed = true; window.removeEventListener("message", receive); iframe.remove();
    },
  };
}

export type RenewalStatus = "ready" | "renewing" | "unavailable" | "sign-in-required";
export class SessionRenewalError extends Error {
  constructor(readonly status: "unavailable" | "sign-in-required") { super(status); }
}

const RENEW_BEFORE_MS = 60_000;
const MIN_ATTEMPT_MS = 30_000;
const MAX_AUTOMATIC_FAILURES = 3;
const REQUEST_TIMEOUT_MS = 15_000;

/** Single flight, bounded retries, and explicit wake-up after a sleeping tab. */
export function createSessionRenewal(input: {
  expiresAt: number;
  renew: (signal: AbortSignal) => Promise<number>;
  visible: () => boolean;
  onStatus: (status: RenewalStatus) => void;
  onRenewed?: (wasExpired: boolean) => void;
}) {
  let expiry = input.expiresAt * 1000;
  let stopped = false, denied = false, failures = 0;
  let nextAttempt = 0;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let abort: AbortController | undefined;
  let inFlight: Promise<void> | null = null;
  const clear = () => { if (timer !== undefined) clearTimeout(timer); timer = undefined; };
  const schedule = (delay = expiry - Date.now() - RENEW_BEFORE_MS) => {
    clear();
    if (stopped || denied || failures >= MAX_AUTOMATIC_FAILURES) return;
    timer = setTimeout(() => { void attempt(false); }, Math.max(delay, nextAttempt - Date.now(), 0));
  };
  function attempt(manual: boolean): Promise<void> {
    if (stopped || denied || inFlight) return inFlight ?? Promise.resolve();
    if (!input.visible()) return Promise.resolve();
    if (Date.now() < nextAttempt) return Promise.resolve();
    if (!manual && failures >= MAX_AUTOMATIC_FAILURES) return Promise.resolve();
    if (!manual && Date.now() < expiry - RENEW_BEFORE_MS) { schedule(); return Promise.resolve(); }
    clear();
    nextAttempt = Date.now() + MIN_ATTEMPT_MS;
    const wasExpired = Date.now() >= expiry;
    abort = new AbortController();
    const signal = abort.signal;
    const timeout = setTimeout(() => abort?.abort(), REQUEST_TIMEOUT_MS);
    input.onStatus("renewing");
    inFlight = (async () => {
      try {
        const renewed = (await Promise.resolve().then(() => {
          if (signal.aborted) throw new DOMException("Aborted", "AbortError");
          return input.renew(signal);
        })) * 1000;
        if (stopped) return;
        // A cached/non-advancing JWT must not cause an immediate refresh loop.
        if (!Number.isFinite(renewed) || renewed <= expiry || renewed <= Date.now() + RENEW_BEFORE_MS)
          throw new SessionRenewalError("unavailable");
        expiry = renewed; failures = 0;
        input.onStatus("ready");
        input.onRenewed?.(wasExpired);
        schedule();
      } catch (error) {
        if (stopped) return;
        denied = error instanceof SessionRenewalError && error.status === "sign-in-required";
        failures += 1;
        input.onStatus(denied ? "sign-in-required" : "unavailable");
        const delay = MIN_ATTEMPT_MS * 2 ** (failures - 1);
        nextAttempt = Date.now() + delay;
        schedule(delay);
      } finally {
        clearTimeout(timeout); inFlight = null; abort = undefined;
      }
    })();
    return inFlight;
  }
  return {
    start: () => schedule(),
    wake: () => attempt(false),
    retry: () => attempt(true),
    stop: async () => { stopped = true; clear(); abort?.abort(); await inFlight; },
  };
}
