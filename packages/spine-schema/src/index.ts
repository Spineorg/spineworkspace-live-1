/**
 * Canonical public Spine v1 schema contract.
 *
 * This package exposes declarative schema and registry metadata only. It does
 * not expose tenant data, provider credentials, or the internal Spine runtime.
 */

export * from "./entities.js";
export * from "./universal-envelope.js";
export * from "./business-entities.js";
export * from "./business-context.js";
export * from "./kpi.js";
export * from "./kpi-requirements.js";
export * from "./kpi-evaluator.js";
export * from "./goals-based-architecture.js";
export * from "./goal-progress.js";
export * from "./account-context-assembly.js";
export * from "./entity-link.js";
// Account/Entity Fabric: one business identity across tools (ADR-2026-11-13-03)
export * from "./account-entity-fabric.js";
export * from "./signal.js";
export * from "./work.js";
export * from "./work-loop.js";
export * from "./object-kind.js";
export * from "./entity-policy.js";
export * from "./field-semantics.js";
export * from "./workbenches.js";
export * from "./book-of-records.js";
export * from "./registry.js";
// G-18: versioned field-mapping plane
export * from "./mapping.js";
export * from "./mapping-plane.js";

// Tenant Spine Schema (business context-driven with real business fields and KPIs)
export * from "./tenant-schema.js";

// Generated from the canonical workbench spreadsheets.
export * from "./generated/workbench-schema.js";

// Account Base Schema, Inter-Domain Interaction Graph, and Adaptive Schema Manager (05-STANDARD)
export * from "./account-base-schema.js";
export * from "./domain-interaction-graph.js";
export * from "./adaptive-schema-manager.js";
export * from "./domain-satellite-schemas.js";

// SQL Migrations Convergence (002, 004, 011, 017, 025, 033, 040, 043, 050, 055, 084)
export * from "./accounts-intelligence-os.js";
export * from "./cognitive-artifacts.js";
export * from "./adaptive-spine-12x11.js";
export * as MemoryContinuity from "./memory-continuity-reconciliation.js";
export type {
  MemoryTier,
  MemoryVisibilityScope,
  MemoryPromotionStatus,
} from "./memory-continuity-reconciliation.js";

// G-15: Fortress audit plane (append-oriented, tamper-evident, retention-governed)
export * from "./fortress.js";
export * from "./fortress-writer.js";

// G-10: AI-continuity grounding contract (bind continuity to business context;
// invalidate/mark stale when that context moves — half two, "the decision that matters")
export * from "./grounding.js";
// G-10 × G-15: continuity formation/invalidation emits a Fortress decision-trace
export * from "./continuity-grounding-fortress.js";

// Operational Business Schema (Real ground truth fields from v0-core migrations)
// Concrete models for Emails, Chat/Slack/Discord, Meetings, Tasks, Deals, Invoices, Marketing, etc.
export * as OperationalBusinessSchema from "./operational-business-schema.js";
export type {
  SpineDealRecord,
  SpineCampaignRecord,
  SpineWebsiteVisitor,
} from "./operational-business-schema.js";

// Canonical Object Inventory (Section 19) — Full field definitions for all40 canonical objects
export * from "./canonical-object-inventory.js";

// KPI Families (Section 46.1) — Domain-grouped KPI contracts with signal→work chains
export * from "./kpi-families.js";

// Business Domain Coverage (Section 20) — Runtime domain registry for projection/workbench
export * from "./business-domain-coverage.js";

// Account Intelligence — 14-table schema with 233 typed fields and utility functions
export * as AccountIntelligence from "./account-intelligence.js";
// Older generation duplicated newer names (AccountMaster, AccountTask,
// PlatformHealthMetric, StakeholderOutcome, ValueStream, BusinessContext);
// namespace-scoped to keep the barrel unambiguous while both remain importable.
export type {
  AccountMaster as AccountIntelligenceAccountMaster,
  AccountTask as AccountIntelligenceAccountTask,
  PlatformHealthMetric as AccountIntelligencePlatformHealthMetric,
  StakeholderOutcome as AccountIntelligenceStakeholderOutcome,
  ValueStream as AccountIntelligenceValueStream,
  BusinessContext as AccountIntelligenceBusinessContext,
} from "./account-intelligence.js";

// Universal Account Anchor Architecture — Account as gravitational center
export * from "./account-anchor.js";

// Real database schema — mirrors Neon Postgres + D1 tables
export * as SpineDatabaseSchema from "./spine-database-schema.js";
export type {
  SpineMetric as SpineDatabaseSpineMetric,
  SupportTicket as SpineDatabaseSupportTicket,
} from "./spine-database-schema.js";

// Internal Domain Schemas — 17-table schema across Personal, HR, Legal, and Founder Ops
export * as InternalDomainSchema from "./domain-schemas/internal-domain.js";

// Product, Service & Support — 10-table schema covering product engineering,
// professional services delivery, and customer support operations
export * as ProductServiceDomainSchema from "./domain-schemas/product-service-domain.js";

// Operations Domain — 11-table schema covering Finance/RevOps, Business Ops, and Internal Ops
export * as OperationsDomainSchema from "./domain-schemas/operations-domain.js";

// Revenue Domain — Sales (5), Marketing (4), Content (2) — 11 tables, 181 typed fields
export * as RevenueDomainSchema from "./domain-schemas/revenue-domain.js";

// Account Success & Technical Account Success — 12-table schema with ~220 typed fields
export * as AccountSuccessDomainSchema from "./domain-schemas/account-success-domain.js";
