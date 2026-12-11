import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createBrowserSessionBridge, isSessionBridgeRequest, isSessionBridgeResponse, SESSION_BRIDGE_ENDED, SESSION_BRIDGE_REQUEST, SESSION_BRIDGE_RESPONSE, type SessionBridgeRequest } from "./browser-session";

const scope = { userId: "person-1", tenantId: "tenant-1", workspaceId: "workspace-1" };
const ownerOrigin = "https://identity.example.test";
function browser() {
  const listeners = new Set<(event: MessageEvent<unknown>) => void>();
  const child = { postMessage: vi.fn() };
  const frame = { contentWindow: child, setAttribute: vi.fn(), remove: vi.fn(), src: "", hidden: false, title: "", referrerPolicy: "" };
  vi.stubGlobal("document", { createElement: vi.fn(() => frame), body: { appendChild: vi.fn() } });
  vi.stubGlobal("window", {
    addEventListener: vi.fn((_type, callback) => listeners.add(callback)),
    removeEventListener: vi.fn((_type, callback) => listeners.delete(callback)),
  });
  const message = (data: unknown, origin = ownerOrigin, source: unknown = child) => {
    for (const listener of listeners) listener({ data, origin, source } as MessageEvent<unknown>);
  };
  const last = () => child.postMessage.mock.calls[child.postMessage.mock.calls.length - 1]![0] as SessionBridgeRequest;
  const respond = (status = "current", extras: Record<string, unknown> = {}) => message({
    type: SESSION_BRIDGE_RESPONSE, id: last().id, scope, status,
    ...(status === "current" || status === "renewed" ? { expiresAt: 2_000_000_000 } : {}), ...extras,
  });
  return { child, frame, message, last, respond };
}

beforeEach(() => vi.useFakeTimers());
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); });

describe("credential-free browser session contract", () => {
  it("rejects credentials, unknown fields, partial scope and invalid IDs", () => {
    const request = { type: SESSION_BRIDGE_REQUEST, id: "request-1", action: "renew", scope };
    expect(isSessionBridgeRequest(request)).toBe(true);
    expect(isSessionBridgeRequest({ ...request, token: "secret" })).toBe(false);
    expect(isSessionBridgeRequest({ ...request, scope: { ...scope, token: "secret" } })).toBe(false);
    expect(isSessionBridgeRequest({ ...request, scope: { userId: "person-1" } })).toBe(false);
    expect(isSessionBridgeRequest({ ...request, id: "contains whitespace" })).toBe(false);
    expect(isSessionBridgeResponse({ type: SESSION_BRIDGE_RESPONSE, id: "r1", scope, status: "renewed", expiresAt: 2_000_000_000 })).toBe(true);
    expect(isSessionBridgeResponse({ type: SESSION_BRIDGE_RESPONSE, id: "r1", scope, status: "renewed", expiresAt: 2_000_000_000, token: "secret" })).toBe(false);
    expect(isSessionBridgeResponse({ type: SESSION_BRIDGE_RESPONSE, id: "r1", scope, status: "signed-out", expiresAt: 2_000_000_000 })).toBe(false);
  });
  it.each(["http://identity.example.test", "https://identity.example.test/path", "https://user:pass@identity.example.test", "https://identity.example.test/?token=x"])("rejects unsafe owner %s", owner => {
    browser(); expect(() => createBrowserSessionBridge({ ownerOrigin: owner, scope })).toThrow("invalid_session_owner");
  });
});

describe("browser session transport", () => {
  it("pins frame, destination, origin, source, request and exact scope", async () => {
    const fixture = browser(); const bridge = createBrowserSessionBridge({ ownerOrigin, scope });
    const resolved = vi.fn(); void bridge.status().then(resolved);
    expect(fixture.frame.src).toBe(`${ownerOrigin}/auth/session-bridge`);
    expect(fixture.child.postMessage.mock.calls[0][1]).toBe(ownerOrigin);
    const data = { type: SESSION_BRIDGE_RESPONSE, id: fixture.last().id, scope, status: "current", expiresAt: 2_000_000_000 };
    fixture.message(data, "https://identity.example.test.attacker.test");
    fixture.message(data, ownerOrigin, {});
    fixture.message({ ...data, id: "unrelated" });
    fixture.message({ ...data, scope: { ...scope, workspaceId: "other" } });
    fixture.message({ ...data, token: "forbidden" });
    await Promise.resolve(); expect(resolved).not.toHaveBeenCalled();
    fixture.message(data); await expect(bridge.status()).resolves.toEqual(data); bridge.close();
  });
  it("repeats only the load handshake and never a mutation", async () => {
    const fixture = browser(); const bridge = createBrowserSessionBridge({ ownerOrigin, scope });
    await vi.advanceTimersByTimeAsync(600); expect(fixture.child.postMessage).toHaveBeenCalledTimes(4);
    expect(new Set(fixture.child.postMessage.mock.calls.map(call => call[0].id)).size).toBe(1);
    fixture.respond(); await bridge.status();
    const renew = bridge.renew(new AbortController().signal); await Promise.resolve();
    expect(fixture.last().action).toBe("renew"); const count = fixture.child.postMessage.mock.calls.length;
    await vi.advanceTimersByTimeAsync(1_000); expect(fixture.child.postMessage).toHaveBeenCalledTimes(count);
    fixture.respond("renewed"); await expect(renew).resolves.toBe(2_000_000_000); bridge.close();
  });
  it("cancels aborted renewal and ignores its late response", async () => {
    const fixture = browser(); const bridge = createBrowserSessionBridge({ ownerOrigin, scope }); fixture.respond(); await bridge.status();
    const controller = new AbortController(); const result = bridge.renew(controller.signal); await Promise.resolve();
    const assertion = expect(result).rejects.toMatchObject({ name: "AbortError" }); const id = fixture.last().id;
    controller.abort(); expect(fixture.last()).toMatchObject({ id, action: "cancel" });
    fixture.respond("renewed"); await assertion; bridge.close();
  });
  it("fails closed on bounded handshake timeout", async () => {
    const fixture = browser(); const bridge = createBrowserSessionBridge({ ownerOrigin, scope });
    const assertion = expect(bridge.status()).rejects.toMatchObject({ status: "unavailable" });
    await vi.advanceTimersByTimeAsync(8_000); await assertion;
    expect(fixture.last().action).toBe("cancel"); bridge.close();
  });
  it("session ended cancels renewal, preserves logout reply and notifies the caller", async () => {
    const fixture = browser(); const ended = vi.fn(); const bridge = createBrowserSessionBridge({ ownerOrigin, scope, onSessionEnded: ended });
    fixture.respond(); await bridge.status();
    const renewal = bridge.renew(new AbortController().signal); const assertion = expect(renewal).rejects.toMatchObject({ status: "sign-in-required" });
    const logout = bridge.logout(); await Promise.resolve();
    fixture.message({ type: SESSION_BRIDGE_ENDED }); await assertion; expect(ended).toHaveBeenCalledOnce();
    fixture.respond("signed-out"); await logout; bridge.close();
  });
  it("denies owner rejection without exposing provider error fields", async () => {
    const fixture = browser(); const bridge = createBrowserSessionBridge({ ownerOrigin, scope }); fixture.respond(); await bridge.status();
    const result = bridge.renew(new AbortController().signal); await Promise.resolve(); fixture.respond("sign-in-required");
    await expect(result).rejects.toMatchObject({ status: "sign-in-required" }); bridge.close();
  });
});
