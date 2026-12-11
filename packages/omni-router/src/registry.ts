/**
 * Connector Registry — Manages connector registrations and resolution
 */

import type { ConnectorRegistration, ConnectorCredentials } from "./types";

export class ConnectorRegistry {
  private connectors = new Map<string, ConnectorRegistration>();
  private credentialsStore = new Map<string, ConnectorCredentials>(); // userId:connectorId -> credentials

  /** Register a connector */
  register(connector: ConnectorRegistration): void {
    this.connectors.set(connector.id, connector);
  }

  /** Unregister a connector */
  unregister(connectorId: string): boolean {
    return this.connectors.delete(connectorId);
  }

  /** Get connector by ID */
  get(connectorId: string): ConnectorRegistration | undefined {
    return this.connectors.get(connectorId);
  }

  /** Find connector that provides a specific tool */
  findByTool(toolName: string): ConnectorRegistration | undefined {
    for (const connector of this.connectors.values()) {
      if (connector.tools.includes(toolName)) {
        return connector;
      }
    }
    return undefined;
  }

  /** List all connectors */
  list(): ConnectorRegistration[] {
    return Array.from(this.connectors.values());
  }

  /** List connectors by provider */
  listByProvider(provider: string): ConnectorRegistration[] {
    return Array.from(this.connectors.values()).filter((c) => c.provider === provider);
  }

  /** Store user credentials for a connector */
  setCredentials(userId: string, connectorId: string, credentials: ConnectorCredentials): void {
    this.credentialsStore.set(`${userId}:${connectorId}`, credentials);
  }

  /** Get user credentials for a connector */
  getCredentials(userId: string, connectorId: string): ConnectorCredentials | undefined {
    return this.credentialsStore.get(`${userId}:${connectorId}`);
  }

  /** Remove user credentials */
  removeCredentials(userId: string, connectorId: string): boolean {
    return this.credentialsStore.delete(`${userId}:${connectorId}`);
  }

  /** Check if user has credentials for connector */
  hasCredentials(userId: string, connectorId: string): boolean {
    return this.credentialsStore.has(`${userId}:${connectorId}`);
  }

  /** Get all connectors a user has credentials for */
  getUserConnectors(userId: string): ConnectorRegistration[] {
    const userConnectorIds = new Set<string>();
    for (const key of this.credentialsStore.keys()) {
      if (key.startsWith(`${userId}:`)) {
        userConnectorIds.add(key.split(":")[1]);
      }
    }
    return Array.from(userConnectorIds)
      .map((id) => this.connectors.get(id))
      .filter((c): c is ConnectorRegistration => c !== undefined);
  }

  /** Update connector health status */
  updateHealth(connectorId: string, healthy: boolean): void {
    const connector = this.connectors.get(connectorId);
    if (connector) {
      connector.healthy = healthy;
    }
  }
}

/** Default registry instance */
export const connectorRegistry = new ConnectorRegistry();
