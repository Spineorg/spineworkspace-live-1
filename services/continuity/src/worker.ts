import { WorkerEntrypoint } from "cloudflare:workers";
import { handleMemoryRead, type MemoryReadEnv } from "./memory-read-service";

export { default } from "./index";

/** Only authenticated MCP Connector code receives this read-only capability. */
export class MemoryReadService extends WorkerEntrypoint<MemoryReadEnv> {
  fetch(request: Request): Promise<Response> {
    return handleMemoryRead(request, this.env);
  }
}
