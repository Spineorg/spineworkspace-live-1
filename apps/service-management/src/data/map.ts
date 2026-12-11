import type { ControlPlaneInventory, Topology } from "@spineworkspace/service-management/inventory";
import type { Outcome, ServiceManagementClient } from "./client";

export type MapData = { inventory: ControlPlaneInventory; topology: Topology };

/** Declared services and the dependency graph, read together; the first gate wins. */
export async function loadMap(client: ServiceManagementClient): Promise<Outcome<MapData>> {
  const [inventory, topology] = await Promise.all([client.services(), client.topology()]);
  if (!inventory.ok) return inventory;
  if (!topology.ok) return topology;
  return { ok: true, data: { inventory: inventory.data, topology: topology.data } };
}
