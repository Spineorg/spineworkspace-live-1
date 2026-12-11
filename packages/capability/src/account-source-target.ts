/**
 * Account write target — where the two fabrics meet.
 *
 * Canon: docs/canonical/41-CONNECTION-FABRIC-AND-ACCOUNT-ENTITY-FABRIC.md
 * Decision: docs/canonical/adr/ADR-2026-11-13-03-connection-fabric-and-account-entity-fabric.md
 *
 * A write is addressed to a canonical Spine account, never to a provider id:
 *
 *   canonical account → capability → source record → connection → Governance
 *     → Hermes → source system → readback → reconciliation → Spine
 *
 * This module answers one bounded question before Governance: for this
 * account and this capability, which source record takes the write, and which
 * of this workspace's connections reaches it. It makes no governance decision
 * and executes nothing.
 *
 * It fails closed. An unconfirmed link is never a write target, two eligible
 * sources are never guessed between, and an unusable connection is never
 * replaced by a different provider's record.
 */

import {
  bindingAuthorityFailureCode,
  bindingAuthorityFromConnection,
  bindingAuthorityFromHostBinding,
} from "./binding-authority";
import type { Connection, ConnectionBinding } from "./contracts";

/** One link between a canonical account and a source record. */
export interface AccountSourceLinkRef {
  readonly accountId: string;
  readonly tenantId: string;
  readonly provider: string;
  /** The provider container the record lives in, when known. */
  readonly providerAccountId?: string;
  /** The connection the record was observed through. */
  readonly connectionBindingId: string;
  readonly sourceType: string;
  readonly sourceId: string;
  /** Only `confirmed` links may receive a write. */
  readonly state: "confirmed" | "suggested" | "ambiguous" | "rejected" | "split_required";
}

/** One connection this workspace holds, already judged for usability. */
export interface WorkspaceSourceConnection {
  readonly bindingId: string;
  readonly tenantId: string;
  readonly workspaceId: string;
  readonly provider: string;
  readonly providerAccountId?: string;
  /** Null when usable, otherwise the stable reason code. */
  readonly unusableReason: string | null;
}

export function workspaceConnectionFromHostBinding(
  binding: ConnectionBinding,
  providerAccountId?: string,
  now: Date = new Date()
): WorkspaceSourceConnection | null {
  if (!binding.provider) return null;
  return {
    bindingId: binding.id,
    tenantId: binding.tenantId,
    workspaceId: binding.workspaceId,
    provider: binding.provider,
    ...(providerAccountId ? { providerAccountId } : {}),
    unusableReason: bindingAuthorityFailureCode(bindingAuthorityFromHostBinding(binding), now),
  };
}

export function workspaceConnectionFromConnection(
  connection: Connection,
  providerAccountId?: string
): WorkspaceSourceConnection {
  return {
    bindingId: connection.id,
    tenantId: connection.tenantId,
    workspaceId: connection.workspaceId,
    provider: connection.provider,
    ...(providerAccountId ? { providerAccountId } : {}),
    unusableReason: bindingAuthorityFailureCode(bindingAuthorityFromConnection(connection)),
  };
}

export interface AccountSourceTargetRequest {
  readonly tenantId: string;
  readonly workspaceId: string;
  /** The canonical Spine account id. */
  readonly accountId: string;
  /** Semantic capability, for example `crm.account.update`. */
  readonly capabilityId: string;
  /** Providers the Capability Fabric says can perform this capability. */
  readonly eligibleProviders: readonly string[];
  /**
   * The provider that is authoritative for what is being changed, when the
   * tenant has declared one. Required to choose between two eligible sources.
   */
  readonly authoritativeProvider?: string;
  readonly sourceLinks: readonly AccountSourceLinkRef[];
  /** This workspace's connections, in the resolver's preferred order. */
  readonly connections: readonly WorkspaceSourceConnection[];
}

export interface AccountSourceTarget {
  readonly accountId: string;
  readonly capabilityId: string;
  readonly provider: string;
  readonly sourceType: string;
  readonly sourceId: string;
  /** The first usable connection, in the order the caller supplied. */
  readonly connectionBindingId: string;
  /** Other usable connections that reach the same record. */
  readonly alternateBindingIds: readonly string[];
}

export type AccountSourceTargetFailure =
  | "account_has_no_confirmed_source"
  | "no_eligible_source_for_capability"
  | "ambiguous_source_target"
  | "no_connection_in_workspace"
  | "connection_unusable";

export type AccountSourceTargetResolution =
  | { readonly status: "resolved"; readonly target: AccountSourceTarget }
  | {
      readonly status: "unresolved";
      readonly reason: AccountSourceTargetFailure;
      /** Reason codes of the connections that reach the record but cannot be used. */
      readonly connectionReasons?: readonly string[];
    };

function reaches(connection: WorkspaceSourceConnection, link: AccountSourceLinkRef): boolean {
  return (
    connection.provider === link.provider &&
    (connection.bindingId === link.connectionBindingId ||
      (connection.providerAccountId !== undefined &&
        connection.providerAccountId === link.providerAccountId))
  );
}

function sameRecord(a: AccountSourceLinkRef, b: AccountSourceLinkRef): boolean {
  const scope = (link: AccountSourceLinkRef) =>
    link.providerAccountId ?? `binding:${link.connectionBindingId}`;
  return (
    a.provider === b.provider &&
    scope(a) === scope(b) &&
    a.sourceType === b.sourceType &&
    a.sourceId === b.sourceId
  );
}

export function resolveAccountSourceTarget(
  request: AccountSourceTargetRequest
): AccountSourceTargetResolution {
  const confirmed = request.sourceLinks.filter(
    (link) =>
      link.tenantId === request.tenantId &&
      link.accountId === request.accountId &&
      link.state === "confirmed"
  );
  if (confirmed.length === 0) {
    return { status: "unresolved", reason: "account_has_no_confirmed_source" };
  }

  const eligible = confirmed.filter((link) => request.eligibleProviders.includes(link.provider));
  if (eligible.length === 0) {
    return { status: "unresolved", reason: "no_eligible_source_for_capability" };
  }

  const preferred = request.authoritativeProvider
    ? eligible.filter((link) => link.provider === request.authoritativeProvider)
    : eligible;
  const records = preferred.filter(
    (link, index) => preferred.findIndex((other) => sameRecord(other, link)) === index
  );
  if (records.length !== 1) {
    return {
      status: "unresolved",
      reason:
        records.length === 0 ? "no_eligible_source_for_capability" : "ambiguous_source_target",
    };
  }
  const link = records[0];

  const reaching = request.connections.filter(
    (connection) =>
      connection.tenantId === request.tenantId &&
      connection.workspaceId === request.workspaceId &&
      reaches(connection, link)
  );
  if (reaching.length === 0) {
    return { status: "unresolved", reason: "no_connection_in_workspace" };
  }
  const usable = reaching.filter((connection) => connection.unusableReason === null);
  if (usable.length === 0) {
    return {
      status: "unresolved",
      reason: "connection_unusable",
      connectionReasons: reaching.map((connection) => connection.unusableReason as string),
    };
  }

  return {
    status: "resolved",
    target: {
      accountId: request.accountId,
      capabilityId: request.capabilityId,
      provider: link.provider,
      sourceType: link.sourceType,
      sourceId: link.sourceId,
      connectionBindingId: usable[0].bindingId,
      alternateBindingIds: usable.slice(1).map((connection) => connection.bindingId),
    },
  };
}
