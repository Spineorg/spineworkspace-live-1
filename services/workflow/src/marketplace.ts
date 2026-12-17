/**
 * Marketplace repository — unified registry for connectors, MCP packages, and plugins.
 * Backs the Network, Marketplace, and Platform Control Board surfaces.
 * Single source of truth per (tenant, workspace, item_type, source_id).
 */

export type MarketplaceItemType = "connector" | "mcp_package" | "plugin";

export type MarketplaceItemKind = "connector" | "mcp" | "plugin" | "pack";

export type MarketplaceItemState =
  | "available"
  | "installed"
  | "active"
  | "degraded"
  | "uninstalled";

export type MarketplaceItemStatus = "draft" | "published" | "archived";

export type MarketplaceItemOrigin = "iw_direct" | "host_delegated" | "host_composed";

export interface MarketplaceItemMetadata {
  name?: string;
  description?: string;
  category?: string;
  domain?: string;
  authType?: "oauth" | "api_key" | "managed" | "none";
  logoUrl?: string;
  mcpTools?: string[];
  capabilities?: string[];
  permissions?: string[];
  manifestUrl?: string;
  version?: string;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  [key: string]: any;
}

export interface MarketplaceItem {
  id: string;
  tenantId: string;
  workspaceId?: string;
  itemType: MarketplaceItemType;
  sourceId: string;
  state: MarketplaceItemState;
  kind: MarketplaceItemKind;
  status: MarketplaceItemStatus;
  origin: MarketplaceItemOrigin;
  metadata: MarketplaceItemMetadata;
  installedAt?: string;
  uninstalledAt?: string;
  publishedAt?: string;
  archivedAt?: string;
  updatedAt: string;
  createdAt: string;
}

export interface MarketplaceSummary {
  total: number;
  installed: number;
  active: number;
  degraded: number;
  byType: Record<MarketplaceItemType, number>;
}

function safeJsonParse<T>(raw: string | null | undefined, fallback: T): T {
  if (!raw) return fallback;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

export async function getMarketplaceItems(
  db: D1Database,
  tenantId: string,
  filters: {
    workspaceId?: string;
    itemType?: MarketplaceItemType;
    state?: MarketplaceItemState;
    kind?: MarketplaceItemKind | MarketplaceItemKind[];
    status?: MarketplaceItemStatus | MarketplaceItemStatus[];
  } = {}
): Promise<MarketplaceItem[]> {
  if (!tenantId) return [];

  const conditions = ["tenant_id = ?"];
  const params: (string | null)[] = [tenantId];

  if (filters.workspaceId !== undefined) {
    conditions.push("workspace_id = ?");
    params.push(filters.workspaceId || null);
  }
  if (filters.itemType) {
    conditions.push("item_type = ?");
    params.push(filters.itemType);
  }
  if (filters.state) {
    conditions.push("state = ?");
    params.push(filters.state);
  }
  if (filters.kind) {
    if (Array.isArray(filters.kind)) {
      conditions.push(`kind IN (${filters.kind.map(() => "?").join(", ")})`);
      params.push(...filters.kind);
    } else {
      conditions.push("kind = ?");
      params.push(filters.kind);
    }
  }
  if (filters.status) {
    if (Array.isArray(filters.status)) {
      conditions.push(`status IN (${filters.status.map(() => "?").join(", ")})`);
      params.push(...filters.status);
    } else {
      conditions.push("status = ?");
      params.push(filters.status);
    }
  }

  const where = conditions.join(" AND ");

  try {
    const res = await db
      .prepare(
        `SELECT id, tenant_id, workspace_id, item_type, source_id, state, kind, status, origin, metadata,
                installed_at, uninstalled_at, published_at, archived_at, updated_at, created_at
         FROM marketplace_items
         WHERE ${where}
         ORDER BY updated_at DESC`
      )
      .bind(...params)
      .all<{
        id: string;
        tenant_id: string;
        workspace_id: string | null;
        item_type: MarketplaceItemType;
        source_id: string;
        state: MarketplaceItemState;
        kind: MarketplaceItemKind;
        status: MarketplaceItemStatus;
        origin: MarketplaceItemOrigin;
        metadata: string;
        installed_at: string | null;
        uninstalled_at: string | null;
        published_at: string | null;
        archived_at: string | null;
        updated_at: string;
        created_at: string;
      }>();

    return (res.results || []).map((row) => ({
      id: row.id,
      tenantId: row.tenant_id,
      workspaceId: row.workspace_id || undefined,
      itemType: row.item_type,
      sourceId: row.source_id,
      state: row.state,
      kind: row.kind,
      status: row.status,
      origin: row.origin,
      metadata: safeJsonParse<MarketplaceItemMetadata>(row.metadata, {}),
      installedAt: row.installed_at || undefined,
      uninstalledAt: row.uninstalled_at || undefined,
      publishedAt: row.published_at || undefined,
      archivedAt: row.archived_at || undefined,
      updatedAt: row.updated_at,
      createdAt: row.created_at,
    }));
  } catch (err) {
    console.error("[marketplace] getMarketplaceItems failed:", err);
    return [];
  }
}

export async function getMarketplaceItem(
  db: D1Database,
  tenantId: string,
  itemType: MarketplaceItemType,
  sourceId: string,
  workspaceId?: string
): Promise<MarketplaceItem | null> {
  if (!tenantId) return null;
  try {
    const row = await db
      .prepare(
        `SELECT id, tenant_id, workspace_id, item_type, source_id, state, kind, status, origin, metadata,
                installed_at, uninstalled_at, published_at, archived_at, updated_at, created_at
         FROM marketplace_items
         WHERE tenant_id = ? AND item_type = ? AND source_id = ? AND workspace_id = ?`
      )
      .bind(tenantId, itemType, sourceId, workspaceId || null)
      .first<{
        id: string;
        tenant_id: string;
        workspace_id: string | null;
        item_type: MarketplaceItemType;
        source_id: string;
        state: MarketplaceItemState;
        kind: MarketplaceItemKind;
        status: MarketplaceItemStatus;
        origin: MarketplaceItemOrigin;
        metadata: string;
        installed_at: string | null;
        uninstalled_at: string | null;
        published_at: string | null;
        archived_at: string | null;
        updated_at: string;
        created_at: string;
      }>();

    if (!row) return null;
    return {
      id: row.id,
      tenantId: row.tenant_id,
      workspaceId: row.workspace_id || undefined,
      itemType: row.item_type,
      sourceId: row.source_id,
      state: row.state,
      kind: row.kind,
      status: row.status,
      origin: row.origin,
      metadata: safeJsonParse<MarketplaceItemMetadata>(row.metadata, {}),
      installedAt: row.installed_at || undefined,
      uninstalledAt: row.uninstalled_at || undefined,
      publishedAt: row.published_at || undefined,
      archivedAt: row.archived_at || undefined,
      updatedAt: row.updated_at,
      createdAt: row.created_at,
    };
  } catch (err) {
    console.error("[marketplace] getMarketplaceItem failed:", err);
    return null;
  }
}

export async function getMarketplaceItemById(
  db: D1Database,
  tenantId: string,
  id: string
): Promise<MarketplaceItem | null> {
  if (!tenantId) return null;
  try {
    const row = await db
      .prepare(
        `SELECT id, tenant_id, workspace_id, item_type, source_id, state, kind, status, origin, metadata,
                installed_at, uninstalled_at, published_at, archived_at, updated_at, created_at
         FROM marketplace_items
         WHERE tenant_id = ? AND id = ?`
      )
      .bind(tenantId, id)
      .first<{
        id: string;
        tenant_id: string;
        workspace_id: string | null;
        item_type: MarketplaceItemType;
        source_id: string;
        state: MarketplaceItemState;
        kind: MarketplaceItemKind;
        status: MarketplaceItemStatus;
        origin: MarketplaceItemOrigin;
        metadata: string;
        installed_at: string | null;
        uninstalled_at: string | null;
        published_at: string | null;
        archived_at: string | null;
        updated_at: string;
        created_at: string;
      }>();

    if (!row) return null;
    return {
      id: row.id,
      tenantId: row.tenant_id,
      workspaceId: row.workspace_id || undefined,
      itemType: row.item_type,
      sourceId: row.source_id,
      state: row.state,
      kind: row.kind,
      status: row.status,
      origin: row.origin,
      metadata: safeJsonParse<MarketplaceItemMetadata>(row.metadata, {}),
      installedAt: row.installed_at || undefined,
      uninstalledAt: row.uninstalled_at || undefined,
      publishedAt: row.published_at || undefined,
      archivedAt: row.archived_at || undefined,
      updatedAt: row.updated_at,
      createdAt: row.created_at,
    };
  } catch (err) {
    console.error("[marketplace] getMarketplaceItemById failed:", err);
    return null;
  }
}

export async function listMarketplaceItemsByKind(
  db: D1Database,
  tenantId: string,
  kind: MarketplaceItemKind | "all",
  options: { status?: MarketplaceItemStatus | MarketplaceItemStatus[] } = {}
): Promise<MarketplaceItem[]> {
  if (kind === "all") {
    return getMarketplaceItems(db, tenantId, { status: options.status || "published" });
  }
  return getMarketplaceItems(db, tenantId, { kind, status: options.status || "published" });
}

export async function publishMarketplaceItem(
  db: D1Database,
  tenantId: string,
  item: Omit<
    MarketplaceItem,
    | "id"
    | "tenantId"
    | "installedAt"
    | "uninstalledAt"
    | "updatedAt"
    | "createdAt"
    | "publishedAt"
    | "archivedAt"
    | "status"
  > & { status?: MarketplaceItemStatus }
): Promise<MarketplaceItem> {
  const now = new Date().toISOString();
  const id = crypto.randomUUID();
  const metadataJson = JSON.stringify(item.metadata || {});

  try {
    await db
      .prepare(
        `INSERT INTO marketplace_items
         (id, tenant_id, workspace_id, item_type, source_id, state, kind, status, origin, metadata, installed_at, uninstalled_at, published_at, archived_at, updated_at, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(tenant_id, workspace_id, item_type, source_id) DO UPDATE SET
           state = COALESCE(excluded.state, marketplace_items.state),
           kind = excluded.kind,
           status = 'published',
           origin = COALESCE(excluded.origin, marketplace_items.origin),
           metadata = excluded.metadata,
           published_at = COALESCE(marketplace_items.published_at, excluded.updated_at),
           archived_at = NULL,
           updated_at = excluded.updated_at`
      )
      .bind(
        id,
        tenantId,
        item.workspaceId || null,
        item.itemType,
        item.sourceId,
        item.state || "available",
        item.kind || "connector",
        "published",
        item.origin || "iw_direct",
        metadataJson,
        null,
        null,
        now,
        null,
        now,
        now
      )
      .run();

    return {
      ...item,
      tenantId,
      id,
      state: item.state || "available",
      kind: item.kind || "connector",
      status: "published",
      publishedAt: now,
      updatedAt: now,
      createdAt: now,
    };
  } catch (err) {
    console.error("[marketplace] publishMarketplaceItem failed:", err);
    throw new Error("Failed to publish marketplace item");
  }
}

export async function archiveMarketplaceItem(
  db: D1Database,
  tenantId: string,
  id: string
): Promise<void> {
  const now = new Date().toISOString();
  try {
    await db
      .prepare(
        `UPDATE marketplace_items
         SET status = 'archived', archived_at = ?, updated_at = ?
         WHERE tenant_id = ? AND id = ?`
      )
      .bind(now, now, tenantId, id)
      .run();
  } catch (err) {
    console.error("[marketplace] archiveMarketplaceItem failed:", err);
    throw new Error("Failed to archive marketplace item");
  }
}

export async function installMarketplaceItem(
  db: D1Database,
  tenantId: string,
  item: Omit<
    MarketplaceItem,
    | "id"
    | "tenantId"
    | "installedAt"
    | "uninstalledAt"
    | "updatedAt"
    | "createdAt"
    | "publishedAt"
    | "archivedAt"
  >
): Promise<MarketplaceItem> {
  const now = new Date().toISOString();
  const id = crypto.randomUUID();
  const metadataJson = JSON.stringify(item.metadata || {});
  const installedAt = item.state === "installed" || item.state === "active" ? now : null;

  try {
    await db
      .prepare(
        `INSERT INTO marketplace_items
         (id, tenant_id, workspace_id, item_type, source_id, state, kind, status, origin, metadata, installed_at, uninstalled_at, updated_at, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(tenant_id, workspace_id, item_type, source_id) DO UPDATE SET
           state = excluded.state,
           kind = excluded.kind,
           status = excluded.status,
           origin = excluded.origin,
           metadata = excluded.metadata,
           installed_at = COALESCE(excluded.installed_at, marketplace_items.installed_at),
           uninstalled_at = NULL,
           updated_at = excluded.updated_at`
      )
      .bind(
        id,
        tenantId,
        item.workspaceId || null,
        item.itemType,
        item.sourceId,
        item.state,
        item.kind || "connector",
        item.status || "draft",
        item.origin,
        metadataJson,
        installedAt,
        null,
        now,
        now
      )
      .run();

    return {
      ...item,
      tenantId,
      id,
      installedAt: installedAt || undefined,
      updatedAt: now,
      createdAt: now,
    };
  } catch (err) {
    console.error("[marketplace] installMarketplaceItem failed:", err);
    throw new Error("Failed to install marketplace item");
  }
}

export async function uninstallMarketplaceItem(
  db: D1Database,
  tenantId: string,
  itemType: MarketplaceItemType,
  sourceId: string,
  workspaceId?: string
): Promise<void> {
  const now = new Date().toISOString();
  try {
    await db
      .prepare(
        `UPDATE marketplace_items
         SET state = 'uninstalled', uninstalled_at = ?, updated_at = ?
         WHERE tenant_id = ? AND item_type = ? AND source_id = ? AND workspace_id = ?`
      )
      .bind(now, now, tenantId, itemType, sourceId, workspaceId || null)
      .run();
  } catch (err) {
    console.error("[marketplace] uninstallMarketplaceItem failed:", err);
    throw new Error("Failed to uninstall marketplace item");
  }
}

export async function getMarketplaceSummary(
  db: D1Database,
  tenantId: string
): Promise<MarketplaceSummary> {
  const items = await getMarketplaceItems(db, tenantId);
  const byType: Record<MarketplaceItemType, number> = {
    connector: 0,
    mcp_package: 0,
    plugin: 0,
  };

  for (const item of items) {
    byType[item.itemType] = (byType[item.itemType] || 0) + 1;
  }

  return {
    total: items.length,
    installed: items.filter((i) => i.state === "installed" || i.state === "active").length,
    active: items.filter((i) => i.state === "active").length,
    degraded: items.filter((i) => i.state === "degraded").length,
    byType,
  };
}
