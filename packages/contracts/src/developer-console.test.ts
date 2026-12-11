import { describe, expect, it } from "vitest";
import {
  parseDeveloperCheck,
  parseDeveloperConsoleSnapshot,
  parseDeveloperWebhook,
} from "./developer-console";
const scope = { tenantId: "tenant-a", workspaceId: "workspace-a" };
const check = {
  id: "dck_fixture",
  actorId: "actor-a",
  operationId: "session_actor",
  method: "GET",
  path: "/api/v1/workbench/actor",
  state: "completed",
  statusCode: 200,
  durationMs: 5,
  createdAt: "2026-11-10T12:00:00Z",
  completedAt: "2026-11-10T12:00:00Z",
};
const hook = {
  id: "dwh_fixture",
  name: "Receiver",
  url: "https://hooks.example.com/events",
  eventType: "developer.check.completed",
  state: "paused",
  revision: 1,
  createdAt: check.createdAt,
  updatedAt: check.createdAt,
  signingConfigured: true,
};
function snapshot() {
  return {
    scope,
    coverage: "console_api_checks",
    asOf: check.createdAt,
    operations: [],
    requests: [check],
    usage: { since: check.createdAt, requests: 1, completed: 1, errors: 0, averageDurationMs: 5 },
    webhookRuntime: {
      available: true,
      allowedOrigins: ["https://hooks.example.com"],
      eventTypes: ["developer.check.completed"],
    },
    webhooks: [hook],
    deliveries: [],
  };
}
describe("developer public DTO projections", () => {
  it("reconstructs only published fields and drops signing/request material", () => {
    expect(parseDeveloperCheck({ ...check, token: "hidden" })).toEqual(check);
    expect(
      parseDeveloperWebhook({ ...hook, signingSecret: "hidden", secret_ciphertext: "hidden" })
    ).toEqual(hook);
    expect(
      parseDeveloperConsoleSnapshot({ ...snapshot(), rawLogs: ["hidden"], secret: "hidden" }, scope)
    ).toEqual(snapshot());
  });
  it.each([
    {},
    { ...snapshot(), scope: { ...scope, tenantId: "other" } },
    { ...snapshot(), scope: { ...scope, workspaceId: "other" } },
    { ...snapshot(), requests: null },
    { ...snapshot(), usage: {} },
    { ...snapshot(), coverage: "all_traffic" },
  ])("rejects missing/foreign/unsupported evidence", (value) => {
    expect(parseDeveloperConsoleSnapshot(value, scope)).toBeNull();
  });
  it("rejects credential-bearing destination URLs and unknown lifecycle states", () => {
    expect(
      parseDeveloperWebhook({ ...hook, url: "https://user:pass@hooks.example.com" })
    ).toBeNull();
    expect(parseDeveloperWebhook({ ...hook, url: "https://hooks.example.com?token=x" })).toBeNull();
    expect(parseDeveloperWebhook({ ...hook, state: "ready" })).toBeNull();
    expect(parseDeveloperCheck({ ...check, statusCode: NaN })).toBeNull();
  });
  it("cannot label a queued delivery as acknowledged", () => {
    const value = {
      ...snapshot(),
      deliveries: [
        {
          id: "ddl_fixture",
          eventId: "evt_fixture",
          endpointId: hook.id,
          payloadSha256: "a".repeat(64),
          state: "queued",
          attempts: 0,
          createdAt: check.createdAt,
          deliveredAt: null,
          receiptVerified: true,
          lastError: null,
        },
      ],
    };
    expect(parseDeveloperConsoleSnapshot(value, scope)).toBeNull();
  });
});
