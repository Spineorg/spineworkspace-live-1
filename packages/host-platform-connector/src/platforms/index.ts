/**
 * Host Platform Registry
 *
 * Central registry for all host platform clients.
 */

import type {
  HostPlatform,
  HostPlatformClient,
  HostPlatformCredentials,
  HostPlatformRegistry,
} from "../types";
import { ChatGPTPlatformClient } from "./chatgpt";
import { ClaudePlatformClient } from "./claude";

class HostPlatformRegistryImpl implements HostPlatformRegistry {
  private clients: Map<HostPlatform, HostPlatformClient> = new Map();

  register(platform: HostPlatform, client: HostPlatformClient): void {
    this.clients.set(platform, client);
  }

  get(platform: HostPlatform): HostPlatformClient | undefined {
    return this.clients.get(platform);
  }

  getAll(): HostPlatformClient[] {
    return Array.from(this.clients.values());
  }
}

// Singleton instance
export const hostPlatformRegistry = new HostPlatformRegistryImpl();

// Register built-in platforms
export function registerBuiltinPlatforms(
  credentialsMap: Map<HostPlatform, HostPlatformClient["constructor"]["prototype"]["credentials"]>
): void {
  // ChatGPT
  if (credentialsMap.has("chatgpt")) {
    const creds = credentialsMap.get("chatgpt")!;
    hostPlatformRegistry.register("chatgpt", new ChatGPTPlatformClient(creds));
  }

  // Claude
  if (credentialsMap.has("claude")) {
    const creds = credentialsMap.get("claude")!;
    hostPlatformRegistry.register("claude", new ClaudePlatformClient(creds));
  }
}

export function getPlatformClient(
  platform: HostPlatform,
  credentials: HostPlatformCredentials | Record<string, unknown>
): HostPlatformClient | null {
  switch (platform) {
    case "chatgpt":
      return new ChatGPTPlatformClient(credentials as HostPlatformCredentials);
    case "claude":
      return new ClaudePlatformClient(credentials as HostPlatformCredentials);
    default:
      return null;
  }
}

export { ChatGPTPlatformClient } from "./chatgpt";
export { ClaudePlatformClient } from "./claude";
