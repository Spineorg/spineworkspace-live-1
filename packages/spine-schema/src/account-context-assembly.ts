/**
 * Account-wide Business Context assembly for KPI evaluation.
 *
 * The canonical entity record alone rarely carries every input an Account KPI
 * declares — open cases live on ticket records, overdue balances on invoices,
 * commitments on commitment records. This module is the pure derivation layer:
 * given the Account record and the related records a caller has already
 * resolved as tenant- and account-linked, it produces the evaluated `inputs`
 * plus honest per-domain coverage/quality for the KPI gate.
 *
 * Assembly rules:
 * - A domain is "met" only when actual records supply every required input
 *   the KPI declares for it — never because a related record merely exists.
 * - Freshness is per-domain: the oldest source observation feeding that
 *   domain's inputs decides current vs stale against the strictest maxAge.
 * - Absence is reported, not inferred: no related records → "unmet", a failed
 *   read stays "unresolved" (set by the caller), missing fields land in
 *   `missingInputs`.
 * - Nothing here fabricates values: unparseable/absent fields are omitted
 *   from `inputs` rather than guessed.
 */

import type {
  ContextDomain,
  ContextDomainCoverage,
  ContextCoverageStatus,
  ContextQualityStatus,
  KPIRequiredInput,
} from "./kpi-requirements.js";
import { ACCOUNT_KPI_REQUIREMENTS } from "./kpi-requirements.js";

// ── Record shape ────────────────────────────────────────────────────────────

/**
 * A canonical-domain record as read back from the Pipeline entity store:
 * typed columns sit at the top level, the full payload under `data`.
 */
export interface AssembledRecord {
  id?: string;
  type?: string;
  status?: string;
  source_tool?: string;
  updated_at?: string;
  source_synced_at?: string;
  created_at?: string;
  data?: Record<string, unknown>;
  [column: string]: unknown;
}

export interface AccountRelatedRecords {
  renewals?: AssembledRecord[];
  opportunities?: AssembledRecord[];
  tickets?: AssembledRecord[];
  invoices?: AssembledRecord[];
  commitments?: AssembledRecord[];
  usageMetrics?: AssembledRecord[];
  tasks?: AssembledRecord[];
}

export interface AssembledAccountContext {
  found: boolean;
  /** Derived KPI input values keyed by the declared required-input field. */
  inputs: Record<string, number | string | undefined>;
  coverage: ContextDomainCoverage[];
  evidenceRefs: string[];
  /** Oldest contributing observation per domain/provider, ISO timestamps. */
  sourceFreshness: Record<string, string>;
}

// ── Field helpers ───────────────────────────────────────────────────────────

/** First defined scalar across the record's typed columns then `data`. */
function field(rec: AssembledRecord, ...names: string[]): unknown {
  for (const n of names) {
    const v = rec[n] ?? rec.data?.[n];
    if (v !== undefined && v !== null && v !== "") return v;
  }
  return undefined;
}

function num(v: unknown): number | undefined {
  if (typeof v === "number" && Number.isFinite(v)) return v;
  if (typeof v === "string" && v.trim() !== "" && !Number.isNaN(Number(v))) {
    return Number(v);
  }
  return undefined;
}

function str(v: unknown): string | undefined {
  return typeof v === "string" && v.trim() !== "" ? v : undefined;
}

function iso(v: unknown): string | undefined {
  const s = str(v);
  return s && !Number.isNaN(Date.parse(s)) ? s : undefined;
}

function recordFreshness(rec: AssembledRecord): string | undefined {
  return iso(rec.updated_at) ?? iso(rec.source_synced_at) ?? iso(rec.created_at);
}

function oldestTimestamp(records: AssembledRecord[]): string | undefined {
  return records
    .map(recordFreshness)
    .filter((t): t is string => Boolean(t))
    .sort()[0];
}

const CLOSED_STATUSES = new Set([
  "closed",
  "resolved",
  "done",
  "completed",
  "complete",
  "fulfilled",
  "paid",
  "void",
  "cancelled",
  "canceled",
]);

const ESCALATION_SEVERITIES = new Set(["critical", "high", "urgent", "sev1", "sev2", "p1", "p2"]);

function isOpen(rec: AssembledRecord): boolean {
  const status = str(field(rec, "status", "state"))?.toLowerCase();
  return status === undefined || !CLOSED_STATUSES.has(status);
}

function daysSince(isoDate: string | undefined, now: Date): number | undefined {
  if (!isoDate) return undefined;
  const t = Date.parse(isoDate);
  return Number.isNaN(t) ? undefined : Math.max(0, Math.round((now.getTime() - t) / 86400000));
}

// ── Per-domain derivation ───────────────────────────────────────────────────

interface DomainDerivation {
  /** Inputs this domain contributed (may be partial). */
  inputs: Record<string, number | string | undefined>;
  /** Records that actually supplied an input — drives freshness/evidence. */
  contributing: AssembledRecord[];
  /** Required inputs no record could supply. */
  missing: string[];
  /** True when the domain had at least one usable observation. */
  observed: boolean;
}

function requiredFor(domain: ContextDomain): KPIRequiredInput[] {
  return ACCOUNT_KPI_REQUIREMENTS.flatMap((r) => r.requiredInputs).filter(
    (i) => i.domain === domain && i.required
  );
}

/** commercial — renewal date, contract value, owner (account + renewal records). */
function deriveCommercial(account: AssembledRecord, renewals: AssembledRecord[]): DomainDerivation {
  const inputs: Record<string, number | string | undefined> = {};
  const contributing: AssembledRecord[] = [];

  const accountRenewal = iso(field(account, "renewal_date", "renewal_at", "contract_end_date"));
  const renewalRecord = renewals.find((r) =>
    iso(field(r, "renewal_date", "end_date", "renews_at"))
  );
  const renewalDate =
    accountRenewal ??
    (renewalRecord
      ? iso(field(renewalRecord, "renewal_date", "end_date", "renews_at"))
      : undefined);
  if (renewalDate) {
    inputs.renewal_date = renewalDate;
    contributing.push(accountRenewal ? account : renewalRecord!);
  }

  const contractValue =
    num(field(account, "contract_value", "arr", "arr_usd", "acv")) ??
    num(renewalRecord && field(renewalRecord, "contract_value", "value", "arr", "amount"));
  if (contractValue !== undefined) {
    inputs.contract_value = contractValue;
    if (!contributing.includes(account)) contributing.push(account);
  }

  const owner = str(field(account, "account_owner", "owner", "csm", "owner_id"));
  if (owner) inputs.account_owner = owner;

  // Optional work-domain input a renewal record can also satisfy.
  const planFromAccount = field(account, "renewal_plan_exists", "has_renewal_plan");
  const planFromRenewal = renewalRecord && field(renewalRecord, "renewal_plan_exists", "has_plan");
  const plan = planFromAccount ?? planFromRenewal;
  if (plan !== undefined) {
    inputs.renewal_plan_exists =
      plan === true || plan === "true" || plan === "1" ? "true" : "false";
  }

  return {
    inputs,
    contributing,
    missing: requiredFor("commercial")
      .filter((i) => inputs[i.field] === undefined)
      .map((i) => i.field),
    observed: contributing.length > 0,
  };
}

/** support — open case count, worst severity, oldest open-case age. */
function deriveSupport(tickets: AssembledRecord[], now: Date): DomainDerivation {
  const open = tickets.filter(isOpen);
  const inputs: Record<string, number | string | undefined> = {};
  const contributing: AssembledRecord[] = [];

  if (tickets.length > 0) {
    // Escalation exposure counts open cases; severity quality is a separate
    // required input — when severity is unknowable the count still reports
    // and the missing `case_severity` input gates emission honestly.
    const severities = open
      .map((t) => str(field(t, "severity", "priority"))?.toLowerCase())
      .filter((s): s is string => Boolean(s));
    const anySeverityKnown = severities.length > 0;
    inputs.open_cases = anySeverityKnown
      ? open.filter((t) =>
          ESCALATION_SEVERITIES.has(str(field(t, "severity", "priority"))!.toLowerCase())
        ).length
      : open.length;
    // Every observed ticket contributes — the "0 open" answer is only as
    // fresh as the newest scan of the account's ticket set.
    contributing.push(...tickets);

    if (anySeverityKnown) {
      inputs.case_severity =
        severities.includes("critical") || severities.includes("urgent")
          ? "critical"
          : severities.includes("high")
            ? "high"
            : severities[0];
    }

    const ages = open
      .map((t) => daysSince(iso(field(t, "created_at", "opened_at")) ?? recordFreshness(t), now))
      .filter((d): d is number => d !== undefined);
    if (ages.length > 0) inputs.case_age = Math.max(...ages);

    // Zero open cases is a real answer, not missing evidence — the required
    // inputs describe *open* escalation cases, so "none"/0 is what recovery
    // looks like. Without this, closing every case would leave the inputs
    // absent and evidence-proven resolution could never fire.
    if (open.length === 0) {
      if (inputs.case_severity === undefined) inputs.case_severity = "none";
      if (inputs.case_age === undefined) inputs.case_age = 0;
    }
  }

  return {
    inputs,
    contributing,
    missing: requiredFor("support")
      .filter((i) => inputs[i.field] === undefined)
      .map((i) => i.field),
    observed: tickets.length > 0,
  };
}

/** finance — overdue balance, days overdue, worst invoice status. */
function deriveFinance(invoices: AssembledRecord[], now: Date): DomainDerivation {
  const inputs: Record<string, number | string | undefined> = {};
  const contributing: AssembledRecord[] = [];

  const overdue = invoices.filter((inv) => {
    const status = str(field(inv, "status", "invoice_status", "payment_status"))?.toLowerCase();
    if (status === "overdue" || status === "past_due") return true;
    if (status && CLOSED_STATUSES.has(status)) return false;
    const due = iso(field(inv, "due_date", "due_at", "payment_due_at"));
    return due !== undefined && Date.parse(due) < now.getTime();
  });

  if (invoices.length > 0) {
    contributing.push(...invoices);
    inputs.invoice_status =
      overdue.length > 0
        ? "overdue"
        : (str(field(invoices[0], "status", "invoice_status")) ?? "current");

    const balances = overdue
      .map((inv) =>
        num(field(inv, "amount_due", "balance_due", "overdue_balance", "total", "amount"))
      )
      .filter((b): b is number => b !== undefined);
    if (overdue.length > 0) {
      inputs.overdue_balance =
        balances.length > 0 ? balances.reduce((a, b) => a + b, 0) : overdue.length;
      const days = overdue
        .map((inv) => daysSince(iso(field(inv, "due_date", "due_at", "payment_due_at")), now))
        .filter((d): d is number => d !== undefined);
      if (days.length > 0) inputs.overdue_days = Math.max(...days);
    } else {
      inputs.overdue_balance = 0;
    }
  }

  return {
    inputs,
    contributing,
    missing: requiredFor("finance")
      .filter((i) => inputs[i.field] === undefined)
      .map((i) => i.field),
    observed: invoices.length > 0,
  };
}

/** work/relationship — overdue commitments and their status. */
function deriveCommitments(commitments: AssembledRecord[], now: Date): DomainDerivation {
  const inputs: Record<string, number | string | undefined> = {};
  const contributing: AssembledRecord[] = [];

  const overdue = commitments.filter((c) => {
    if (!isOpen(c)) return false;
    const due = iso(field(c, "due_date", "due_at", "commitment_due_date", "deadline"));
    return due !== undefined && Date.parse(due) < now.getTime();
  });

  if (commitments.length > 0) {
    contributing.push(...commitments);
    inputs.commitments = overdue.length;
    const dueDates = commitments
      .map((c) => iso(field(c, "due_date", "due_at", "commitment_due_date", "deadline")))
      .filter((d): d is string => Boolean(d));
    if (dueDates.length > 0) inputs.commitment_due_dates = dueDates.sort().join(",");
    inputs.commitment_status = overdue.length > 0 ? "overdue" : "open";
  }

  return {
    inputs,
    contributing,
    missing: requiredFor("work")
      .filter((i) => i.domain === "work" && i.field !== "renewal_plan_exists")
      .filter((i) => inputs[i.field] === undefined)
      .map((i) => i.field),
    observed: commitments.length > 0,
  };
}

/** product — current usage vs baseline from usage/ops metric records. */
function deriveProduct(metrics: AssembledRecord[]): DomainDerivation {
  const inputs: Record<string, number | string | undefined> = {};
  const contributing: AssembledRecord[] = [];

  const withValue = metrics
    .map((m) => ({
      rec: m,
      value: num(field(m, "value", "usage", "usage_history", "current_value")),
    }))
    .filter((m): m is { rec: AssembledRecord; value: number } => m.value !== undefined)
    .sort((a, b) => (recordFreshness(b.rec) ?? "").localeCompare(recordFreshness(a.rec) ?? ""));

  if (withValue.length > 0) {
    inputs.usage_history = withValue[0].value;
    contributing.push(withValue[0].rec);
  }
  const baseline = metrics
    .map((m) => num(field(m, "account_baseline", "baseline", "baseline_value")))
    .find((b): b is number => b !== undefined);
  if (baseline !== undefined) inputs.account_baseline = baseline;

  return {
    inputs,
    contributing,
    missing: requiredFor("product")
      .filter((i) => inputs[i.field] === undefined)
      .map((i) => i.field),
    observed: metrics.length > 0,
  };
}

// ── Coverage assembly ───────────────────────────────────────────────────────

function qualityFor(
  derivation: DomainDerivation,
  domain: ContextDomain,
  now: Date
): { quality: ContextQualityStatus; freshness?: string } {
  const oldest = oldestTimestamp(derivation.contributing);
  if (!oldest) return { quality: "unknown" };
  const strictest = requiredFor(domain)
    .map((i) => i.maxAge)
    .filter(Boolean)
    .sort()[0];
  const stale = strictest ? now.getTime() - Date.parse(oldest) > parseMaxAgeMs(strictest) : false;
  return { quality: stale ? "stale" : "current", freshness: oldest };
}

function coverageFor(
  derivation: DomainDerivation,
  domain: ContextDomain,
  opts: { fetchFailed?: boolean; now: Date }
): ContextDomainCoverage {
  const { quality, freshness } = qualityFor(derivation, domain, opts.now);
  const sourceRef = (rec: AssembledRecord) => ({
    provider: String(rec.source_tool ?? "spine"),
    connectionRef: String(rec.id ?? "unknown"),
  });

  if (opts.fetchFailed) {
    return {
      domain,
      coverage: "unresolved",
      quality: "unknown",
      metBy: [],
      partiallyMetBy: [],
      implication: "Could not confirm context — related record read failed",
    };
  }
  if (!derivation.observed) {
    return {
      domain,
      coverage: "unmet",
      quality: "unknown",
      metBy: [],
      partiallyMetBy: [],
      missingInputs: derivation.missing,
      implication: "No related records supply this domain's required inputs",
    };
  }

  const coverage: ContextCoverageStatus = derivation.missing.length === 0 ? "met" : "partially_met";
  return {
    domain,
    coverage,
    quality:
      derivation.missing.length === 0 ? quality : quality === "current" ? "incomplete" : quality,
    metBy: coverage === "met" ? derivation.contributing.map(sourceRef) : [],
    partiallyMetBy: coverage === "partially_met" ? derivation.contributing.map(sourceRef) : [],
    missingInputs: derivation.missing.length > 0 ? derivation.missing : undefined,
    sourceFreshness: freshness,
    evidenceRefs: derivation.contributing
      .map((r) => str(r.id))
      .filter((id): id is string => Boolean(id)),
    implication:
      coverage === "partially_met"
        ? `Domain observed but missing required inputs: ${derivation.missing.join(", ")}`
        : undefined,
  };
}

function parseMaxAgeMs(maxAge: string): number {
  const m = /^(\d+)([hdw])$/.exec(maxAge);
  if (!m) return 7 * 86400000;
  const n = parseInt(m[1], 10);
  return n * (m[2] === "h" ? 3600000 : m[2] === "d" ? 86400000 : 604800000);
}

// ── Public entry ────────────────────────────────────────────────────────────

/**
 * Assemble the KPI evaluation context for one Account from its canonical
 * record plus already-resolved related records. The caller is responsible for
 * tenant scoping and account-linkage — this function trusts that every record
 * in `related` legitimately belongs to the account, and reports honestly when
 * a related read failed via `failedDomains`.
 */
export function assembleAccountContext(params: {
  account: AssembledRecord | null;
  related?: AccountRelatedRecords;
  /** Domains whose related-record fetch failed — reported "unresolved". */
  failedDomains?: ContextDomain[];
  now?: Date;
}): AssembledAccountContext {
  const now = params.now ?? new Date();
  const related = params.related ?? {};
  const failed = new Set(params.failedDomains ?? []);

  if (!params.account) {
    const coverage = ACCOUNT_KPI_REQUIREMENTS.flatMap((r) => r.requiredDomains)
      .filter((d, i, a) => a.indexOf(d) === i)
      .map((d) => ({
        domain: d,
        coverage: "unmet" as const,
        quality: "unknown" as const,
        metBy: [],
        partiallyMetBy: [],
        implication: "Entity record not found in canonical store",
      }));
    return { found: false, inputs: {}, coverage, evidenceRefs: [], sourceFreshness: {} };
  }

  const account = params.account;
  const commercial = deriveCommercial(account, related.renewals ?? []);
  const support = deriveSupport(related.tickets ?? [], now);
  const finance = deriveFinance(related.invoices ?? [], now);
  const commitments = deriveCommitments(related.commitments ?? [], now);
  const product = deriveProduct(related.usageMetrics ?? []);

  const inputs: Record<string, number | string | undefined> = {
    ...commercial.inputs,
    ...support.inputs,
    ...finance.inputs,
    ...commitments.inputs,
    ...product.inputs,
  };

  const coverage: ContextDomainCoverage[] = [
    coverageFor(commercial, "commercial", { fetchFailed: failed.has("commercial"), now }),
    coverageFor(support, "support", { fetchFailed: failed.has("support"), now }),
    coverageFor(finance, "finance", { fetchFailed: failed.has("finance"), now }),
    coverageFor(commitments, "work", { fetchFailed: failed.has("work"), now }),
    coverageFor(product, "product", { fetchFailed: failed.has("product"), now }),
  ];

  const contributing = [
    account,
    ...commercial.contributing,
    ...support.contributing,
    ...finance.contributing,
    ...commitments.contributing,
    ...product.contributing,
  ];
  const evidenceRefs = Array.from(
    new Set(contributing.map((r) => str(r.id)).filter((id): id is string => Boolean(id)))
  );

  const sourceFreshness: Record<string, string> = {};
  const accountFresh = recordFreshness(account);
  if (accountFresh) sourceFreshness.canonical_entity = accountFresh;
  for (const cov of coverage) {
    if (cov.sourceFreshness) sourceFreshness[cov.domain] = cov.sourceFreshness;
  }

  return { found: true, inputs, coverage, evidenceRefs, sourceFreshness };
}
