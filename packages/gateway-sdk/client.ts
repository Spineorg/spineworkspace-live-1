import type {
  GatewayUser,
  GatewayOrganization,
  GatewayUserRole,
  GatewayConnectedApp,
  GatewayEntity360,
  GatewayMemoryEntry,
} from "./types";

// Read lazily and guarded: browsers built by Vite or other bundlers have no `process`, and importing this module must
// never throw there.
function baseUrl(): string {
  const env = typeof process === "undefined" ? undefined : process.env?.NEXT_PUBLIC_GATEWAY_URL;
  return env || "/api/gateway";
}

async function apiCall<T>(endpoint: string, options?: RequestInit): Promise<T> {
  const url = `${baseUrl()}${endpoint}`;
  const res = await fetch(url, {
    cache: "no-store",
    ...options,
  });

  if (!res.ok) {
    throw new Error(`Gateway API error: ${res.status} ${res.statusText}`);
  }

  return res.json();
}

/**
 * Essential Method 1: Get authenticated user
 */
export async function getUser(): Promise<GatewayUser> {
  return apiCall<GatewayUser>("/user");
}

/**
 * Essential Method 2: Get user's organization
 */
export async function getOrganization(userId: string): Promise<GatewayOrganization> {
  return apiCall<GatewayOrganization>(`/organization?userId=${userId}`);
}

/**
 * Essential Method 3: Get user's role and permissions
 */
export async function getUserRole(userId: string, orgId: string): Promise<GatewayUserRole> {
  return apiCall<GatewayUserRole>(`/user-role?userId=${userId}&orgId=${orgId}`);
}

/**
 * Essential Method 4: Get connected apps
 */
export async function getConnectedApps(orgId: string): Promise<GatewayConnectedApp[]> {
  return apiCall<GatewayConnectedApp[]>(`/connected-apps?orgId=${orgId}`);
}

/**
 * Essential Method 5: Hydrate Entity360
 */
export async function hydrateEntity360(userId: string, orgId: string): Promise<GatewayEntity360> {
  return apiCall<GatewayEntity360>("/entity360", {
    method: "POST",
    body: JSON.stringify({ userId, orgId }),
    headers: { "Content-Type": "application/json" },
  });
}

/**
 * Bonus: Search memory
 */
export async function searchMemory(userId: string, query: string): Promise<GatewayMemoryEntry[]> {
  return apiCall<GatewayMemoryEntry[]>(
    `/memory/search?userId=${userId}&q=${encodeURIComponent(query)}`
  );
}

/**
 * Bonus: Add memory entry
 */
export async function addMemory(
  userId: string,
  type: "conversation" | "decision" | "action",
  content: string,
  metadata?: Record<string, any>
): Promise<GatewayMemoryEntry> {
  return apiCall<GatewayMemoryEntry>("/memory", {
    method: "POST",
    body: JSON.stringify({ userId, type, content, metadata }),
    headers: { "Content-Type": "application/json" },
  });
}
