import { z } from "zod";
import { provisioningBindingProjectionSchema } from "./universal-provisioning";
import { mcpProvisioningReadModelSchema } from "./mcp-provisioning";
const tool = z.object({
  name: z.string().regex(/^[a-zA-Z0-9_.-]{1,128}$/),
  description: z.string().max(2000),
  inputSchema: z.record(z.string(), z.unknown()),
});
const resource = z.object({
  uri: z.string().min(1).max(2048),
  name: z.string().max(240),
  description: z.string().max(2000),
  mimeType: z.string().max(240).nullable(),
});
const promptArgument = z.object({
  name: z.string().regex(/^[a-zA-Z0-9_.-]{1,128}$/),
  description: z.string().max(2000),
  required: z.boolean(),
});
const prompt = z.object({
  name: z.string().regex(/^[a-zA-Z0-9_.-]{1,128}$/),
  description: z.string().max(2000),
  arguments: z.array(promptArgument).max(100),
});
export const mcpInventorySnapshot = z.object({
  version: z.literal("mcp-inventory.v1"),
  scope: z.object({ tenantId: z.string().min(1), workspaceId: z.string().min(1) }),
  discoveryConfigured: z.boolean(),
  execution: z.literal("dynamic_endpoint_adapter_unavailable"),
  items: z
    .array(
      z.object({
        serverId: z.string().min(1),
        name: z.string(),
        url: z.string().url(),
        revision: z.number().int().positive(),
        state: z.enum([
          "queued",
          "discovering",
          "discovered",
          "active",
          "paused",
          "revoked",
          "failed",
          "stale",
        ]),
        attempt: z.number().int().nonnegative(),
        snapshotHash: z
          .string()
          .regex(/^[a-f0-9]{64}$/)
          .nullable(),
        reviewedHash: z
          .string()
          .regex(/^[a-f0-9]{64}$/)
          .nullable(),
        tools: z.array(tool).max(100),
        resources: z.array(resource).max(100),
        prompts: z.array(prompt).max(100),
        lastError: z.string().nullable(),
        updatedAt: z.string(),
        provisioning: mcpProvisioningReadModelSchema.optional(),
      })
    )
    .max(100),
  provisioningBindings: z.array(provisioningBindingProjectionSchema).max(100).optional(),
});
export type McpInventorySnapshot = z.infer<typeof mcpInventorySnapshot>;
export type McpDiscoveredTool = z.infer<typeof tool>;
export type McpDiscoveredResource = z.infer<typeof resource>;
export type McpDiscoveredPrompt = z.infer<typeof prompt>;
export function parseMcpInventorySnapshot(value: unknown): McpInventorySnapshot | null {
  const result = mcpInventorySnapshot.safeParse(value);
  return result.success ? result.data : null;
}

/** Small user command, bounded by bytes and time before parsing or forwarding. */
export async function readMcpCommand(request: Request): Promise<unknown> {
  const reader = request.body?.getReader();
  if (!reader) throw new SyntaxError("invalid_mcp_request");
  let timeout: ReturnType<typeof setTimeout> | undefined;
  const deadline = new Promise<never>((_resolve, reject) => {
    timeout = setTimeout(() => reject(new SyntaxError("invalid_mcp_request")), 2000);
  });
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    while (true) {
      const item = await Promise.race([reader.read(), deadline]);
      if (item.done) break;
      size += item.value.byteLength;
      if (size > 1024) throw new SyntaxError("invalid_mcp_request");
      chunks.push(item.value);
    }
    const bytes = new Uint8Array(size);
    let offset = 0;
    for (const chunk of chunks) {
      bytes.set(chunk, offset);
      offset += chunk.length;
    }
    try {
      return JSON.parse(new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(bytes));
    } catch {
      throw new SyntaxError("invalid_mcp_request");
    }
  } finally {
    if (timeout) clearTimeout(timeout);
    void reader.cancel().catch(() => {});
    reader.releaseLock();
  }
}
