import { describe, expect, it } from "vitest";
import {
  canReadMemory,
  filterReadableMemory,
  memoryClassesUsed,
  type MemoryClassification,
  type MemoryReader,
} from "./memory-classification";

const reader: MemoryReader = { tenantId: "t1", principalId: "p1", agentId: "twin-1" };

const user = (principalId: string, tenantId = "t1"): MemoryClassification => ({
  scope: { class: "user", tenantId, principalId },
  category: "preference",
  sensitivity: "internal",
});
const org = (tenantId = "t1"): MemoryClassification => ({
  scope: { class: "organizational", tenantId },
  category: "decision",
  sensitivity: "internal",
});
const agent = (agentId: string): MemoryClassification => ({
  scope: { class: "agentic", tenantId: "t1", agentId },
  category: "lesson",
  sensitivity: "internal",
});

describe("memory classification access", () => {
  it("lets a person read only their own user memory", () => {
    expect(canReadMemory(user("p1"), reader)).toBe(true);
    expect(canReadMemory(user("p2"), reader)).toBe(false);
  });

  it("never grants a role access to another person's user memory", () => {
    const admin = { ...reader, roles: ["admin", "owner"] } as MemoryReader;
    expect(canReadMemory(user("p2"), admin)).toBe(false);
  });

  it("shares organizational memory within the tenant only", () => {
    expect(canReadMemory(org(), reader)).toBe(true);
    expect(canReadMemory(org("t2"), reader)).toBe(false);
  });

  it("scopes agentic memory to the acting agent", () => {
    expect(canReadMemory(agent("twin-1"), reader)).toBe(true);
    expect(canReadMemory(agent("twin-2"), reader)).toBe(false);
    expect(canReadMemory(agent("twin-1"), { tenantId: "t1", principalId: "p1" })).toBe(false);
  });

  it("denies every class across tenants", () => {
    expect(canReadMemory(user("p1", "t2"), reader)).toBe(false);
  });

  it("withholds restricted memory unless the ceiling is raised", () => {
    const restricted: MemoryClassification = { ...org(), sensitivity: "restricted" };
    expect(canReadMemory(restricted, reader)).toBe(false);
    expect(canReadMemory(restricted, reader, { ceiling: "restricted" })).toBe(true);
  });

  it("does not let origin change the outcome", () => {
    expect(canReadMemory({ ...user("p2"), origin: "d1" }, reader)).toBe(false);
    expect(canReadMemory({ ...org(), origin: "anything" }, reader)).toBe(true);
  });
});

describe("filterReadableMemory", () => {
  it("passes unclassified evidence and drops unreadable memory", () => {
    const items = [
      { id: "crm" },
      { id: "mine", memory: user("p1") },
      { id: "theirs", memory: user("p2") },
      { id: "org", memory: org() },
    ];
    expect(filterReadableMemory(items, reader).map((i) => i.id)).toEqual(["crm", "mine", "org"]);
  });

  it("reports the classes that contributed, in canonical order", () => {
    const items = [{ memory: agent("twin-1") }, { memory: user("p1") }, {}];
    expect(memoryClassesUsed(items)).toEqual(["user", "agentic"]);
  });
});
