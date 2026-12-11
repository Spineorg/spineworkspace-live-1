import { describe, expect, it } from "vitest";
import { hostObservationEnvelope } from "./host-observation";
import { oauthClientHostId } from "./lib/oauth-constants";

const actor = {
  tenant_id: "tenant-spine-innovtech",
  user_id: "user-founder",
  workspace_id: "workspace-founder",
  roles: ["Member"],
  host_adapter: "grok",
};

const gmail = {
  content_type: "external_signal",
  title: "Fixture company setup note",
  body: "Fixture summary only. This is not a real mailbox record.",
  host: "grok",
  provider: "gmail",
  provider_object_type: "message",
  provider_object_id: "fixture-message-id",
  observed_at: "2026-11-02T06:00:00.000Z",
  evidence_refs: ["gmail:message:fixture-message-id"],
  observation: {
    consent: true,
    thread_id: "fixture-thread-id",
    subject: "Fixture company setup",
    participants: ["founder@example.com", "colleague@example.com"],
    summary: "Fixture summary only. This is not a real mailbox record.",
  },
};

describe("Grok Gmail review intake", () => {
  it("recognizes a Grok OAuth client and does not relabel it as ChatGPT", () => {
    expect(oauthClientHostId("grok-custom-connector")).toBe("grok");
    expect(oauthClientHostId("xai-mcp-client")).toBe("grok");
    expect(oauthClientHostId("openai-chatgpt")).toBe("openai-chatgpt");
    expect(oauthClientHostId("some-other-client")).toBe("some-other-client");
  });

  it("queues a consented Gmail record as Grok evidence, not canonical truth", () => {
    const envelope = hostObservationEnvelope(gmail, actor);
    expect(envelope.source_type).toBe("host_observation");
    expect(envelope.payload._host).toBe("grok");
    expect(envelope.payload.source_system).toBe("gmail");
    expect(envelope.payload._source_id).toBe("fixture-message-id");
    expect(envelope.payload.observation).toMatchObject({
      consent: true,
      thread_id: "fixture-thread-id",
    });
    expect(envelope.tenant_id).toBe("tenant-spine-innovtech");
    expect(envelope.metadata).toMatchObject({
      host: "grok",
      provider: "gmail",
      source_plane: "host",
      workspace_id: "workspace-founder",
    });
    expect(JSON.stringify(envelope)).not.toMatch(/access_token|refresh_token|client_secret/i);
  });

  it.each([
    ["consent", { ...gmail, observation: { ...gmail.observation, consent: false } }, "gmail_consent_required"],
    ["thread", { ...gmail, observation: { ...gmail.observation, thread_id: "" } }, "gmail_thread_id_required"],
    ["participants", { ...gmail, observation: { ...gmail.observation, participants: [] } }, "gmail_participants_required"],
    ["credential", { ...gmail, observation: { ...gmail.observation, refresh_token: "nope" } }, "provider_credentials_not_accepted"],
    ["host", gmail, "gmail_verified_grok_host_required"],
    ["other-host", gmail, "gmail_verified_grok_host_required"],
  ])("rejects a Gmail record with a bad %s", (_label, input, message) => {
    const bound =
      _label === "host"
        ? { ...actor, host_adapter: undefined }
        : _label === "other-host"
          ? { ...actor, host_adapter: "chatgpt" }
          : actor;
    expect(() => hostObservationEnvelope(input, bound)).toThrow(message);
  });
});
