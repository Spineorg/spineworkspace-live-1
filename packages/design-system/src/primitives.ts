// @spineworkspace/design-system — SpineWorkspace Design Language v1
// One visual system. Multiple product surfaces. One interaction grammar.
// Layers: Foundation / Core / Spine / Twin / Platform
// Contract: docs/web-legacy/designs/SPINE_DESIGN_LANGUAGE_V1.md
// Showcase: apps/web/app/design-system/page.tsx

// ===== Foundation =====
export { iwTokens } from "./foundation/tokens";
export type { IwTokens } from "./foundation/tokens";
export {
  APP_FAVICON_CDN,
  APP_LOGO_CDN,
  API_LAYERS,
  DESIGN_PLANES,
  PLATFORM_APPS,
  appLogoUrl,
  appsForLayer,
} from "./foundation/app-logos";
export type { ApiLayer, CatalogApp } from "./foundation/app-logos";

// ===== Core (primitives) — Complete shadcn/ui + custom =====
export * from "./components/ui/accordion";
export * from "./components/ui/alert";
export * from "./components/ui/alert-dialog";
export * from "./components/ui/aspect-ratio";
export * from "./components/ui/avatar";
export * from "./components/ui/badge";
export * from "./components/ui/breadcrumb";
export * from "./components/ui/button";
export * from "./components/ui/calendar";
export * from "./components/ui/card";
export * from "./components/ui/carousel";
export * from "./components/ui/chart";
export * from "./components/ui/checkbox";
export * from "./components/ui/collapsible";
export * from "./components/ui/command";
export * from "./components/ui/context-menu";
export * from "./components/ui/dialog";
export * from "./components/ui/drawer";
export * from "./components/ui/dropdown-menu";
export * from "./components/ui/form";
export * from "./components/ui/hover-card";
export * from "./components/ui/input";
export * from "./components/ui/input-otp";
export * from "./components/ui/label";
export * from "./components/ui/menubar";
export * from "./components/ui/navigation-menu";
export * from "./components/ui/pagination";
export * from "./components/ui/popover";
export * from "./components/ui/progress";
export * from "./components/ui/radio-group";
export * from "./components/ui/resizable";
export * from "./components/ui/scroll-area";
export * from "./components/ui/select";
export * from "./components/ui/separator";
export * from "./components/ui/sheet";
export * from "./components/ui/sidebar";
export * from "./components/ui/skeleton";
export * from "./components/ui/slider";
export * from "./components/ui/sonner";
export * from "./components/ui/switch";
export * from "./components/ui/table";
export * from "./components/ui/tabs";
export * from "./components/ui/textarea";
export * from "./components/ui/toast";
export * from "./components/ui/toggle";
export * from "./components/ui/toggle-group";
export * from "./components/ui/tooltip";

// Core — SpineWorkspace custom primitives
export { StatusDot, StatusPill } from "./core/status";
export type { StatusContrast, StatusTone } from "./core/status";
export { Table as CoreTable, TableHeader as CoreTableHeader, TableBody as CoreTableBody, TableRow as CoreTableRow, TableHead as CoreTableHead, TableCell as CoreTableCell } from "./core/table";
export { DataTable } from "./core/data-table";
export type { DataTableColumn, DataTableDensity } from "./core/data-table";
export { CommandBar, CommandGroup } from "./core/command-bar";
export type { CommandItem } from "./core/command-bar";

// ===== Spine (Business Context primitives) =====
export { EntityCard, EntityHeader, ContextSection, WorkSection } from "./spine/entity";
export { Field, FieldGroup } from "./spine/field";
export { EvidenceRef, EvidenceList } from "./spine/evidence";
export { EventItem, EventTimeline } from "./spine/event";
export { WorkItem, WorkList } from "./spine/work";
export type { WorkAllocation, WorkState } from "./spine/work";
export { KPI, KPIGrid } from "./spine/kpi";
export { DomainPackRow, CANONICAL_DOMAINS } from "./spine/domain-pack";
export type { CanonicalDomainId, DomainPackState } from "./spine/domain-pack";

// ===== Twin (contextual cognitive grammar — never a panel, sidebar, or column) =====
export { TwinInvocation, TwinMark } from "./twin/invocation";
export { TwinContextAssembly } from "./twin/assembly";
export type { AssemblySource } from "./twin/assembly";
export { TwinProposalCard } from "./twin/proposal";
export type { ProposalState } from "./twin/proposal";
export { TwinApprovalCard } from "./twin/approval";
export type { ApprovalState, ApprovalConstraint } from "./twin/approval";
export { TwinVerificationReceipt } from "./twin/verification";
export type { ReceiptState } from "./twin/verification";
export { ProposalDiff } from "./twin/proposal-diff";
export type { DiffField } from "./twin/proposal-diff";

// ===== Platform (integration & governance surfaces) =====
// Tone-based Badge is the canonical badge for product surfaces (semantic
// states: success / warning / danger / info / neutral / primary). The shadcn
// badge remains importable via "@spineworkspace/design-system/components/ui/badge".
export {
  PlatformBadge,
  PlatformBadge as Badge,
  StatusBadge,
  HealthBadge,
  LifecycleBadge,
  GrantBadge,
  MatrixStateBadge,
  AssetTypeBadge,
  ASSET_TYPES,
} from "./platform/badges";
export type { PlatformBadgeTone as BadgeTone, AssetType } from "./platform/badges";
export { Banner, Panel, EmptyState, IconButton } from "./platform/banner";
export { OneAccessHeader, OneAccessMark, PageHeader } from "./platform/shell";
// Operational truth: five-state model, source stamps, state surfaces.
export {
  ok,
  zero,
  unbound,
  denied,
  errorState,
  withStaleness,
  fromRecords,
  hasData,
} from "./platform/operational-state";
export type { OperationalState, OperationalStateKind, SourceRef } from "./platform/operational-state";
export { SourceStamp } from "./platform/source-stamp";
export { StateSurface } from "./platform/state-surface";
export { consoleFieldLabelClass, Inspector, InspectorSection, InspectorField, InspectorFields } from "./platform/inspector";
export type { InspectorSectionKind } from "./platform/inspector";
export { OrgEnvSwitcher } from "./platform/switcher";
// Role mapping: one identity, one authority chain.
export { AuthorityChain } from "./platform/authority-chain";
export type { AuthorityActor, ActorKind } from "./platform/authority-chain";
export { ActingAs } from "./platform/acting-as";
export { RoleMatrix } from "./platform/role-matrix";
export type { RoleDecision, RoleMatrixRow } from "./platform/role-matrix";
export { StageRail } from "./platform/stage-rail";
export type { RailStage, StageState } from "./platform/stage-rail";
export { AppLogo } from "./platform/app-logo";
export type {
  AccessContext,
  CrossAppUrls,
  Environment,
  GrantStatus,
  HealthStatus,
  HostClient,
  HostClientId,
  LifecycleStatus,
  MatrixCellState,
  Tenant,
  Workspace,
} from "./platform/context";
export { HOST_CLIENTS, HOST_CLIENT_LIST } from "./platform/hosts";

// ===== Brand — Primary Logo =====
export { LogoPrimary, LogoMark, LogoPrimaryInline } from "./components/logo-primary";

// ===== Theme presentation =====
export { ThemeProvider } from "./components/theme-provider";
export { ThemeToggle } from "./components/theme-toggle";

// ===== Hooks =====
export { useToast, toast } from "./hooks/use-toast";

// ===== Utils =====
export { cn } from "./lib/utils";
