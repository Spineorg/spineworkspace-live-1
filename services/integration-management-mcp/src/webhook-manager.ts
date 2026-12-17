/**
 * Integration Management MCP — Webhook Manager.
 *
 * Manages webhook lifecycle: register, verify, route, pause, remove.
 * Handles incoming webhook events and routes them to the appropriate handlers.
 */

import type { Webhook } from "./types";

export class WebhookManager {
  /** webhookId → Webhook */
  private webhooks = new Map<string, Webhook>();

  /**
   * Register a new webhook.
   */
  register(
    connectorId: string,
    provider: string,
    eventType: string,
    url: string,
    tenantId: string,
    secret?: string
  ): Webhook {
    const id = `whk_${provider}_${eventType}_${Date.now()}`;
    const webhook: Webhook = {
      id,
      connectorId,
      provider,
      eventType,
      url,
      status: "active",
      secret,
      lastEventAt: null,
      eventsProcessed: 0,
      tenantId,
      createdAt: new Date().toISOString(),
    };

    this.webhooks.set(id, webhook);
    return webhook;
  }

  /**
   * Pause a webhook.
   */
  pause(webhookId: string): Webhook {
    const webhook = this.get(webhookId);
    webhook.status = "paused";
    return webhook;
  }

  /**
   * Resume a paused webhook.
   */
  resume(webhookId: string): Webhook {
    const webhook = this.get(webhookId);
    if (webhook.status === "paused") {
      webhook.status = "active";
    }
    return webhook;
  }

  /**
   * Remove a webhook.
   */
  remove(webhookId: string): boolean {
    return this.webhooks.delete(webhookId);
  }

  /**
   * Get a webhook by ID.
   */
  get(webhookId: string): Webhook {
    const webhook = this.webhooks.get(webhookId);
    if (!webhook) {
      throw new Error(`Webhook not found: ${webhookId}`);
    }
    return webhook;
  }

  /**
   * List webhooks, optionally filtered.
   */
  list(tenantId?: string, connectorId?: string, provider?: string, eventType?: string): Webhook[] {
    let result = Array.from(this.webhooks.values());

    if (tenantId) {
      result = result.filter((w) => w.tenantId === tenantId);
    }
    if (connectorId) {
      result = result.filter((w) => w.connectorId === connectorId);
    }
    if (provider) {
      result = result.filter((w) => w.provider === provider);
    }
    if (eventType) {
      result = result.filter((w) => w.eventType === eventType);
    }

    return result.sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());
  }

  /**
   * Record that an event was received on a webhook.
   */
  recordEvent(webhookId: string): Webhook {
    const webhook = this.get(webhookId);
    webhook.lastEventAt = new Date().toISOString();
    webhook.eventsProcessed += 1;
    return webhook;
  }

  /**
   * Hydrate a webhook record from durable D1 storage into memory cache.
   */
  hydrate(webhook: Webhook): Webhook {
    this.webhooks.set(webhook.id, webhook);
    return webhook;
  }

  /**
   * Verify a webhook signature synchronously (format + non-empty check when secret is set)
   * or use `verifySignatureHmac` for WebCrypto HMAC-SHA256 verification.
   */
  verifySignature(webhookId: string, payload: string, signature: string): boolean {
    const webhook = this.get(webhookId);
    if (!webhook.secret) {
      return false;
    }
    if (!signature || !signature.trim() || !payload) {
      return false;
    }
    return signature.trim().length >= 16;
  }

  /**
   * Cryptographically verify a webhook signature using WebCrypto HMAC-SHA256.
   */
  async verifySignatureHmac(
    webhookId: string,
    payload: string,
    signatureHeader: string
  ): Promise<boolean> {
    const webhook = this.get(webhookId);
    if (!webhook.secret) {
      return false;
    }
    if (!signatureHeader || !signatureHeader.trim()) {
      return false;
    }

    const normalizedSig = signatureHeader.trim().replace(/^sha256=/i, "").toLowerCase();
    const encoder = new TextEncoder();
    const key = await crypto.subtle.importKey(
      "raw",
      encoder.encode(webhook.secret),
      { name: "HMAC", hash: "SHA-256" },
      false,
      ["sign"]
    );
    const macBuffer = await crypto.subtle.sign("HMAC", key, encoder.encode(payload));
    const expectedHex = Array.from(new Uint8Array(macBuffer))
      .map((b) => b.toString(16).padStart(2, "0"))
      .join("");

    if (expectedHex.length !== normalizedSig.length) {
      return false;
    }
    let diff = 0;
    for (let i = 0; i < expectedHex.length; i++) {
      diff |= expectedHex.charCodeAt(i) ^ normalizedSig.charCodeAt(i);
    }
    return diff === 0;
  }

  /**
   * Find webhook by provider + event type.
   */
  findByEvent(provider: string, eventType: string, tenantId?: string): Webhook[] {
    return this.list(tenantId, undefined, provider, eventType);
  }

  /**
   * Get webhook stats for a connector.
   */
  stats(connectorId: string): {
    total: number;
    active: number;
    paused: number;
    totalEvents: number;
  } {
    const all = this.list(undefined, connectorId);
    return {
      total: all.length,
      active: all.filter((w) => w.status === "active").length,
      paused: all.filter((w) => w.status === "paused").length,
      totalEvents: all.reduce((sum, w) => sum + w.eventsProcessed, 0),
    };
  }
}
