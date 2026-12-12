/**
 * Descope MCP Adapter — connection resolution.
 *
 * Resolves an SpineWorkspace authorizationRef to a Descope-managed outbound
 * connection. This is the single seam between the Capability Fabric's
 * connection identity and Descope's authorization state.
 *
 * Provider-neutral by design: the resolver does not contain Workbench, Twin,
 * OODA, role, or department logic. It resolves references only.
 */

import { DescopeClient } from "./descope-client";
import type { DescopeClientConfig } from "./descope-client";
import type {
  AuthorizationResolutionRequest,
  ResolvedAuthorizationContext,
  ConnectionHealth,
} from "./descope-types";

export class DescopeConnectionResolver {
  private readonly client: DescopeClient;

  constructor(config: DescopeClientConfig) {
    this.client = new DescopeClient(config);
  }

  /** Resolve a valid authorizationRef to an activated Descope connection. */
  async resolve(req: AuthorizationResolutionRequest): Promise<ResolvedAuthorizationContext> {
    if (!req.authorizationRef) {
      throw new Error("authorizationRef is required");
    }
    return this.client.resolveConnection(req);
  }

  /** Health check for an already-resolved connection. */
  async health(connectionId: string): Promise<ConnectionHealth> {
    return this.client.checkHealth(connectionId);
  }
}
