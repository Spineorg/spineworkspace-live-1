import { describe, expect, it, vi } from "vitest";
import { BaseAgent } from "./base";
import type { AgentTask, IntelligenceEnv } from "./types";
import { uploadEvolutionaryMemory } from "../memory/evolutionary-memory";
class TestAgent extends BaseAgent {
  constructor(env: IntelligenceEnv) { super(env, "test", "system"); }
  async execute() { return { agentId: "test", output: "unused", confidence: 0, reasoning: "unused" }; }
}
const task: AgentTask = { taskId: "task", tenantId: "t", userId: "u", objective: "review", context: {}, priority: "high" };
describe("agent reasoning admission", () => {
  it("cannot execute from environment keys alone", async () => {
    const agent = new TestAgent({ OPENAI_API_KEY: "platform-key" } as IntelligenceEnv);
    await expect(agent.think([{ role: "user", content: "hello" }], task)).rejects.toThrow(/Activation required/);
  });
  it("uses the authority-bound gateway and preserves the selected model", async () => {
    const generate = vi.fn().mockResolvedValue({ content: "answer" });
    const resolveModelGateway = vi.fn().mockReturnValue({ generate });
    const agent = new TestAgent({ resolveModelGateway } as unknown as IntelligenceEnv);
    expect(await agent.think([{ role: "user", content: "hello" }], { ...task, model: "host-model" })).toBe("answer");
    expect(resolveModelGateway).toHaveBeenCalledWith({ tenantId: "t", principalId: "u", intent: "agent-reasoning" });
    expect(generate).toHaveBeenCalledWith(expect.objectContaining({ model: "host-model", messages: [{ role: "user", content: "hello" }] }));
  });
  it("propagates handoff instead of returning completed text", async () => {
    const error = new Error("HOST_HANDOFF_REQUIRED");
    const agent = new TestAgent({ resolveModelGateway: () => ({ generate: vi.fn().mockRejectedValue(error) }) } as unknown as IntelligenceEnv);
    await expect(agent.think([], task)).rejects.toBe(error);
  });
});
const event = { type: "agent_log" as const, topicKey: "topic", topicTitle: "Topic", tenantId: "t", eventTitle: "Event", content: "New event" };
function memoryEnv(existing = "ITERATION 1\nOld memory") {
  const run = vi.fn().mockResolvedValue({ success: true });
  const first = vi.fn().mockResolvedValue(existing ? { content: existing } : null);
  const statement = { bind: vi.fn().mockReturnThis(), first, run };
  const nativeRun = vi.fn();
  return { env: { D1: { prepare: vi.fn().mockReturnValue(statement) }, AI: { run: nativeRun } } as unknown as Parameters<typeof uploadEvolutionaryMemory>[0], run, first, nativeRun };
}
describe("memory synthesis admission", () => {
  it("does not call a fixed Workers model or write a revision without admission", async () => {
    const { env, run, nativeRun } = memoryEnv();
    await expect(uploadEvolutionaryMemory(env, event)).rejects.toThrow(/Activation required/);
    expect(run).not.toHaveBeenCalled(); expect(nativeRun).not.toHaveBeenCalled();
  });
  it.each(["failure", "empty"])("does not persist %s synthesis as memory", async mode => {
    const { env, run } = memoryEnv();
    const generate = mode === "failure" ? vi.fn().mockRejectedValue(new Error("handoff")) : vi.fn().mockResolvedValue({ content: "" });
    env.resolveMemoryGateway = () => ({ generate });
    await expect(uploadEvolutionaryMemory(env, event)).rejects.toThrow(); expect(run).not.toHaveBeenCalled();
  });
  it("uses designated admitted intelligence before staging the revision", async () => {
    const { env, run, nativeRun } = memoryEnv();
    const generate = vi.fn().mockResolvedValue({ content: "Revised overview" });
    env.resolveMemoryGateway = vi.fn().mockReturnValue({ generate });
    await uploadEvolutionaryMemory(env, event);
    expect(env.resolveMemoryGateway).toHaveBeenCalledWith("t", "memory-synthesis");
    expect(run).toHaveBeenCalledOnce(); expect(nativeRun).not.toHaveBeenCalled();
  });
  it("initial literal capture requires no model", async () => {
    const { env, run, nativeRun } = memoryEnv(""); await uploadEvolutionaryMemory(env, event);
    expect(run).toHaveBeenCalledOnce(); expect(nativeRun).not.toHaveBeenCalled();
  });
  it("propagates storage failures", async () => {
    const { env, first, run } = memoryEnv(); first.mockRejectedValue(new Error("read failed"));
    await expect(uploadEvolutionaryMemory(env, event)).rejects.toThrow("read failed"); expect(run).not.toHaveBeenCalled();
  });
});
