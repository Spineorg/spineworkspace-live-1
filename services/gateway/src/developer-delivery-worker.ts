import { WorkerEntrypoint } from "cloudflare:workers";
import {
  drainDeveloperDeliveries,
  type DeveloperDeliveryEnv,
  type DeliveryScope,
} from "./developer-delivery";

/** Service-binding RPC only. There is no public dispatch route or private-network fetch binding. */
export class DeveloperDeliveryEntrypoint extends WorkerEntrypoint<DeveloperDeliveryEnv> {
  async dispatch(scope: DeliveryScope, deliveryId?: string) {
    if (
      !scope ||
      typeof scope.tenantId !== "string" ||
      !scope.tenantId ||
      scope.tenantId.length > 200 ||
      typeof scope.workspaceId !== "string" ||
      !scope.workspaceId ||
      scope.workspaceId.length > 200
    )
      throw new Error("invalid_delivery_scope");
    if (
      deliveryId !== undefined &&
      (typeof deliveryId !== "string" || !/^ddl_[a-z0-9_-]{1,150}$/.test(deliveryId))
    )
      throw new Error("invalid_delivery_id");
    return drainDeveloperDeliveries(this.env, (request) => fetch(request), scope, deliveryId);
  }
}
export default {
  fetch() {
    return new Response("Not found", { status: 404 });
  },
  async scheduled(_event: ScheduledEvent, env: DeveloperDeliveryEnv) {
    await drainDeveloperDeliveries(env, (request) => fetch(request));
  },
};
