import { afterEach, describe, expect, it, vi } from "vitest";
import type { ExecutionRefusal } from "@spineworkspace/capability";
import { GovernAuthorityStore, GovernUnavailableError } from "../src/authority";
import { app } from "../src/index";
import {
  APPROVAL_SIGNING_SECRET,
  SERVICE_SECRET,
  buildAuthority,
  commandBody,
  ConnectorStub,
  GovernStub,
} from "./govern-stub";

const refusal: ExecutionRefusal = {
  id: "ref_execution-fixture",
  tenantId: "tenant-fixture",
  workspaceId: "workspace-fixture",
  executionId: "execution-fixture",
  executionPlanId: "plan-fixture",
  governanceDecisionId: "decision-fixture",
  planHash: "a".repeat(64),
  reason: "execution_authority_revoked",
  refusedAt: "2026-11-11T00:00:00.000Z",
  providerDispatched: false,
  requiresNewPlan: true,
};
const acknowledgement = () => Response.json({ recorded: true, refusal });
const readback = () => Response.json({ refusal });
const stalledBody = (cancel: () => Promise<void>) =>
  new Response(
    new ReadableStream<Uint8Array>({ pull: () => new Promise<void>(() => undefined), cancel })
  );
afterEach(() => vi.useRealTimers());

describe("bounded durable refusal persistence", () => {
  it("checks independent owner readback and clears its deadline after success", async () => {
    vi.useFakeTimers();
    const requests: Request[] = [];
    const store = new GovernAuthorityStore(
      {
        fetch: async (request) => {
          requests.push(request);
          return request.method === "POST" ? acknowledgement() : readback();
        },
      },
      "fixture-secret"
    );
    await store.recordRefusal(refusal);
    expect(requests.map((request) => [request.method, new URL(request.url).pathname])).toEqual([
      ["POST", "/v1/authority/refusals"],
      ["GET", "/v1/authority/refusals/execution-fixture"],
    ]);
    expect(await requests[0].json()).toEqual(refusal);
    for (const request of requests) {
      expect(request.headers.get("x-tenant-id")).toBe(refusal.tenantId);
      expect(request.headers.get("x-service-secret")).toBe("fixture-secret");
      expect(request.redirect).toBe("manual");
    }
    expect(vi.getTimerCount()).toBe(0);
  });

  it.each(["post-fetch", "get-fetch", "post-body", "get-body"])(
    "bounds %s even when cancellation is ignored",
    async (mode) => {
      vi.useFakeTimers();
      const requests: Request[] = [];
      const cancel = vi.fn(() => new Promise<void>(() => undefined));
      const store = new GovernAuthorityStore(
        {
          fetch: async (request) => {
            requests.push(request);
            const target = mode.startsWith("post") ? "POST" : "GET";
            if (request.method === target)
              return mode.endsWith("fetch")
                ? new Promise<Response>(() => undefined)
                : stalledBody(cancel);
            return acknowledgement();
          },
        },
        "fixture-secret"
      );
      const outcome = store.recordRefusal(refusal).then(
        () => null,
        (error) => error
      );
      await vi.waitFor(() => expect(requests).toHaveLength(mode.startsWith("post") ? 1 : 2));
      await vi.advanceTimersByTimeAsync(8_001);
      expect(await outcome).toBeInstanceOf(GovernUnavailableError);
      expect(requests.every((request) => request.signal.aborted)).toBe(true);
      if (mode.endsWith("body")) expect(cancel).toHaveBeenCalled();
      expect(vi.getTimerCount()).toBe(0);
    }
  );

  it("shares one deadline across write and independent readback", async () => {
    vi.useFakeTimers();
    const requests: Request[] = [];
    const store = new GovernAuthorityStore(
      {
        fetch: async (request) => {
          requests.push(request);
          if (request.method === "POST") {
            await new Promise((resolve) => setTimeout(resolve, 6_000));
            return acknowledgement();
          }
          return new Promise<Response>(() => undefined);
        },
      },
      "fixture-secret"
    );
    let settled = false;
    const outcome = store
      .recordRefusal(refusal)
      .then(
        () => null,
        (error) => error
      )
      .finally(() => {
        settled = true;
      });
    await vi.advanceTimersByTimeAsync(6_000);
    expect(requests).toHaveLength(2);
    await vi.advanceTimersByTimeAsync(1_999);
    expect(settled).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    expect(await outcome).toBeInstanceOf(GovernUnavailableError);
    expect(vi.getTimerCount()).toBe(0);
  });

  it("does not issue a late readback after a timed-out write finally resolves", async () => {
    vi.useFakeTimers();
    let finishWrite!: (response: Response) => void;
    const fetch = vi.fn(
      () =>
        new Promise<Response>((resolve) => {
          finishWrite = resolve;
        })
    );
    const outcome = new GovernAuthorityStore({ fetch }, "fixture-secret")
      .recordRefusal(refusal)
      .then(
        () => null,
        (error) => error
      );
    await vi.advanceTimersByTimeAsync(8_001);
    expect(await outcome).toBeInstanceOf(GovernUnavailableError);
    finishWrite(acknowledgement());
    await vi.advanceTimersByTimeAsync(0);
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it.each([
    "non2xx",
    "malformed",
    "oversized",
    "empty-chunk-flood",
    "write-mismatch",
    "readback-mismatch",
  ])("refuses %s without certifying persistence", async (mode) => {
    const fetch = vi.fn(async (request: Request) => {
      if (mode === "non2xx") return new Response(null, { status: 503 });
      if (mode === "malformed") return new Response("not json");
      if (mode === "oversized") return new Response(" ".repeat(16_385));
      if (mode === "empty-chunk-flood")
        return new Response(
          new ReadableStream<Uint8Array>({
            pull(controller) {
              controller.enqueue(new Uint8Array());
            },
          })
        );
      if (request.method === "POST")
        return Response.json({
          recorded: true,
          refusal: mode === "write-mismatch" ? { ...refusal, executionId: "other" } : refusal,
        });
      return Response.json({ refusal: { ...refusal, tenantId: "foreign" } });
    });
    await expect(
      new GovernAuthorityStore({ fetch }, "fixture-secret").recordRefusal(refusal)
    ).rejects.toThrow("Durable refusal recording is unavailable");
    expect(fetch).toHaveBeenCalledTimes(mode === "readback-mismatch" ? 2 : 1);
  });

  it("retains a claimed execution and consumed token when refusal storage never answers", async () => {
    const authority = await buildAuthority();
    const govern = new GovernStub();
    govern.add(authority);
    const connector = new ConnectorStub();
    let preflights = 0,
      claimWrites = 0,
      refusalWrites = 0;
    const binding = {
      fetch: async (request: Request) => {
        const path = new URL(request.url).pathname;
        if (path === "/v1/authority/execution-preflight" && ++preflights === 2)
          return Response.json({ error: "authority_changed" }, { status: 403 });
        if (path === "/v1/authority/idempotency/claim") claimWrites++;
        if (path === "/v1/authority/refusals") {
          refusalWrites++;
          return new Promise<Response>(() => undefined);
        }
        return govern.fetch(request);
      },
    };
    const env = { GOVERN: binding, CONNECTOR: connector, SERVICE_SECRET, APPROVAL_SIGNING_SECRET };
    const post = () =>
      app.request(
        "/execute",
        {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify(commandBody(authority.command)),
        },
        env as never
      );
    vi.useFakeTimers();
    const pending = post();
    await vi.waitFor(() => expect(refusalWrites).toBe(1));
    await vi.advanceTimersByTimeAsync(8_001);
    const response = await pending;
    expect(response.status).toBe(503);
    expect(await response.json()).toMatchObject({
      error: { code: "execution_authority_unavailable", detail: { refusalRecorded: false } },
    });
    expect(connector.dispatches).toHaveLength(0);
    expect(claimWrites).toBe(1);
    expect(govern.consumedJtis.size).toBe(1);
    const retry = await post();
    expect(retry.status).toBeGreaterThanOrEqual(400);
    expect(await retry.json()).toMatchObject({ error: { code: "approval_token_rejected" } });
    expect(connector.dispatches).toHaveLength(0);
    expect(claimWrites).toBe(1);
    expect(refusalWrites).toBe(1);
  });
});
