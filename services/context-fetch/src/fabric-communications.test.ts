import { describe, expect, it } from "vitest";
import { communicationsToEvidence, loadFabricCommunications } from "./fabric-communications";

describe("fabric communications", () => {
  it("turns a Spine Fabric mail row into twin evidence", () => {
    const items = communicationsToEvidence(
      [
        {
          canonical_id: "canon-mail-1",
          entity_type: "Conversation",
          name: "Renewal risk",
          data: { subject: "Renewal risk", preview: "Usage down 41%." },
        },
      ],
      "2026-10-11T03:00:00.000Z"
    );
    expect(items).toEqual([
      {
        evidenceId: "fabric:canon-mail-1",
        sourceRef: "spine://entity/conversation/canon-mail-1",
        observedAt: "2026-10-11T03:00:00.000Z",
        freshness: "recent",
        authority: "canonical",
        summary: "Renewal risk",
        redacted: false,
        role: "evidence_artifact",
      },
    ]);
  });

  it("reads every fabric type through the Spine binding and ignores a failed binding", async () => {
    const seen: string[] = [];
    const items = await loadFabricCommunications(
      {
        fetch: async (input) => {
          const url = input instanceof Request ? input.url : String(input);
          seen.push(url);
          return Response.json({
            data: [
              { canonical_id: "canon-mail-1", entity_type: "Conversation", name: "Renewal risk", data: { preview: "Usage down 41%." } },
              { canonical_id: "canon-meet-1", entity_type: "Meeting", name: "QBR", data: { summary: "Thursday 10:00" } },
            ],
          });
        },
      },
      "tenant-a",
      "2026-10-11T03:00:00.000Z"
    );
    expect(seen[0]).toContain("/api/v1/spine/entities?limit=40");
    expect(seen[0]).not.toContain("type=");
    expect(items.map((item) => item.summary)).toEqual(["Usage down 41%.", "Thursday 10:00"]);
    expect(items[1]?.sourceRef).toBe("spine://entity/meeting/canon-meet-1");

    const failed = await loadFabricCommunications(
      { fetch: async () => new Response("no", { status: 503 }) },
      "tenant-a",
      "2026-10-11T03:00:00.000Z"
    );
    expect(failed).toEqual([]);
  });
});
