/**
 * Catalog registration for a managed-provider connector.
 *
 * The managed plane (Nango as managed provider, Composio, Pipedream, or the
 * equivalent) holds the provider connection. This class does not store a
 * credential and does not call the provider. Connect, refresh, and revoke
 * stay on the managed-provider path.
 */

import { BaseConnector, type ConnectorMetadata } from "@spineworkspace/connector-contracts";

export class ManagedProviderConnector extends BaseConnector {
  override getMetadata(): ConnectorMetadata {
    const id = typeof this.config.id === "string" ? this.config.id : "managed-provider";
    const name = typeof this.config.name === "string" ? this.config.name : "Managed connector";
    return {
      id,
      name,
      version: "1.0.0",
      apiVersion: "managed",
      capabilities: { sync: false, webhooks: false },
    };
  }

  async testConnection(): Promise<boolean> {
    return false;
  }
}
