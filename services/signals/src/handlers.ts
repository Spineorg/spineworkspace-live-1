/**
 * Signal handlers — Process and dispatch signals to subscribers
 */

import { SignalMessage } from "./index";
import { SignalStore } from "./store";
import { authorizedSubscriberEndpoint } from "./request-authority";
import { SignalDeliveryStore, deliveryIdempotencyKey } from "./delivery-store";

export interface Env {
  SIGNALS_DB: D1Database;
  SIGNAL_SUBSCRIBER_ENDPOINTS?: string;
}

export class SignalHandler {
  /**
   * Process a signal through the handler chain
   */
  async processSignal(signal: SignalMessage, env: Env): Promise<void> {
    if (!signal.id || !signal.tenant_id || !signal.signal_type || !signal.source_service || !signal.event_name
      || !signal.event_data || typeof signal.event_data !== "object" || Array.isArray(signal.event_data))
      throw new Error("Signal delivery requires a complete tenant-scoped event");
    const store = new SignalStore(env.SIGNALS_DB);

    await store.emit(signal);
    const deliveries = new SignalDeliveryStore(env.SIGNALS_DB);
    const subscriptions = await store.getSubscriptions(signal.tenant_id, signal.signal_type);
    let failures = 0;
    for (const sub of subscriptions) {
      let claim: string | null = null;
      try {
        if (sub.filter && !this.matchesFilter(signal, sub.filter)) continue;
        const endpoint = authorizedSubscriberEndpoint(sub.service, sub.handler_url, env.SIGNAL_SUBSCRIBER_ENDPOINTS);
        if (!endpoint) throw new Error("Subscriber endpoint is not authorized");
        claim = await deliveries.claim(signal.tenant_id, sub.id, signal.id, endpoint);
        if (!claim) continue; // This subscription already acknowledged this signal.
        await this.dispatchToHandler(signal, endpoint, await deliveryIdempotencyKey(signal.tenant_id, sub.id, signal.id));
        await deliveries.acknowledge(signal.tenant_id, sub.id, signal.id, claim);
      } catch {
        failures++;
        if (claim) await deliveries.fail(signal.tenant_id, sub.id, signal.id, claim);
      }
    }
    if (failures) throw new Error(`${failures} subscriber deliveries remain unacknowledged`);
    await store.markProcessed(signal.id, signal.tenant_id);
  }

  /**
   * Dispatch signal to handler endpoint
   */
  private async dispatchToHandler(signal: SignalMessage, handlerUrl: string, idempotencyKey: string): Promise<void> {
    const response = await fetch(handlerUrl, {
      method: "POST",
      redirect: "manual",
      signal: AbortSignal.timeout(10000),
      headers: {
        "Content-Type": "application/json",
        "Idempotency-Key": idempotencyKey,
        "X-Signal-Type": signal.signal_type,
        "X-Tenant-ID": signal.tenant_id,
        "X-Signal-ID": signal.id,
        "X-Request-ID": signal.request_id || "unknown",
      },
      body: JSON.stringify(signal),
    });

    if (!response.ok) {
      throw new Error(`Handler returned ${response.status}: ${response.statusText}`);
    }
  }

  /**
   * Check if signal matches filter criteria
   */
  private matchesFilter(signal: SignalMessage, filter: Record<string, any>): boolean {
    for (const [key, value] of Object.entries(filter)) {
      const signalValue = (signal as any)[key];

      if (typeof value === "object" && value !== null) {
        // Deep match
        if (!this.deepMatch(signalValue, value)) {
          return false;
        }
      } else {
        // Exact match
        if (signalValue !== value) {
          return false;
        }
      }
    }

    return true;
  }

  private deepMatch(value: any, criteria: any): boolean {
    if (typeof criteria !== "object") {
      return value === criteria;
    }

    for (const [k, v] of Object.entries(criteria)) {
      if (value[k] !== v) {
        return false;
      }
    }

    return true;
  }
}
