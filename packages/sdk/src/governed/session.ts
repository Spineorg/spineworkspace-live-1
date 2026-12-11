import type { GovernedTransport } from "../transport.js";
import type { ReadOptions } from "../platform-types.js";
import type { EntryResponse } from "../workspace-types.js";
import type { SessionResponse, WorkbenchActor } from "../workbench-types.js";

/** One Access session and execution authority, as resolved by the Gateway. */
export function createSessionApi(transport: GovernedTransport) {
  return {
    /** The signed-in user, tenant, and saved work profile. */
    me: (options?: ReadOptions) => transport.request<SessionResponse>("/api/v1/auth/me", options),
    /** The human actor the Gateway will execute as. Host sessions are refused. */
    actor: (options?: ReadOptions) => transport.request<WorkbenchActor>("/api/v1/workbench/actor", options),
    entry: (options?: ReadOptions) => transport.request<EntryResponse>("/api/v1/entry", options),
  };
}
