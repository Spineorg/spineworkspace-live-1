> **Canonical source:** `SpineInnovTech/spineworkspace-live/packages/design-system`.
> New product surfaces import `@spineworkspace/design-system/primitives`.
> The package root and existing subpaths remain compatible; application shells are deprecated under `/legacy`.
> External copies are generated source distributions with provenance, not independent UI implementations.
> See `docs/architecture/2026-11-15-platform-surface-ownership.md` for ownership and export commands.

# @spineworkspace/design-system — SpineWorkspace Design Language v1

> **Status: FROZEN (v1.0)** — 2026-09-02  
> **Contract:** `docs/web-legacy/designs/SPINE_DESIGN_LANGUAGE_V1.md`  
> **Showcase:** `apps/web/app/design-system/page.tsx` — live at `/design-system`  
> **Source ownership:** This monorepo is the editable implementation. The standalone repository is a generated distribution target.
> **npm:** `npm install @spineworkspace/design-system` installs the compiled package (ESM, with types). Apps outside Next.js
> import `/primitives`, `/components/*` and `/styles.css`; the package root also re-exports the Next.js-only `/legacy`
> shell. Tailwind v4 apps add `@source "../node_modules/@spineworkspace/design-system/dist";` so the component classes
> are generated. Published by `pnpm release:packages:publish` (see `docs/operations/public-packages.md`).

One visual system. Multiple product surfaces. One interaction grammar.

---

## Quick Start

```tsx
// 1. Import tokens (once, in your app's globals.css)
@import "@spineworkspace/design-system/styles.css";

// 2. Import components
import { Button, Card, KPI, TwinProposalCard } from "@spineworkspace/design-system/primitives";

// 3. Use tokens — never hard-code hex
<div className="bg-card text-card-foreground border border-border">
  <Button variant="default">Save</Button>
</div>
```

---

## Architecture

```
@spineworkspace/design-system
├── Foundation        tokens.css + tokens.ts — single source of truth
├── Core            30+ primitives: Button, Input, Dialog, Table, etc.
├── Spine           Business Context: Entity, Field, Evidence, Event, Work, KPI
├── Twin            Cognitive grammar: Invocation, Assembly, Proposal, Approval, Verification
└── Platform        Governance: Badges, Banner, Panel, OneAccess shell
```

### Foundation — Tokens

All design decisions are CSS variables in `--iw-*` namespace. shadcn aliases (`--background`, `--primary`, etc.) map to these.

| Token | Light | Dark | Role |
|-------|-------|------|------|
| `--iw-bg-primary` | `#F3F6F9` | `#0F1115` | App background |
| `--iw-bg-card` | `#FFFFFF` | `#161A22` | Cards, panels |
| `--iw-border` | `#E8E8E9` | `#262B35` | Default border |
| `--iw-text-primary` | `#032D60` | `#E6E8EC` | Primary text |
| `--iw-primary` | `#0176D3` | `#3B82F6` | Primary action — Salesforce Lightning blue |
| `--iw-slds-brand` | `#0176D3` | `#1B96FF` | Salesforce record chrome |
| `--iw-mule-blue` | `#00A0DF` | `#1AB9E8` | MuleSoft API-path accent |

Work records use the Salesforce Lightning path. Connections use the MuleSoft order: Experience API, Process API, System API. App marks load from the Simple Icons CDN (`simple-icons@15.22.0` on jsDelivr). Apps that release does not publish use the Google favicon CDN.
| `--iw-success` | `#0D9488` | `#2DD4BF` | Success / healthy |
| `--iw-warning` | `#F97316` | `#FB923C` | Warning / pending |
| `--iw-danger` | `#DC2626` | `#F87171` | Danger / denied |
| `--iw-info` | `#2563EB` | `#60A5FA` | Informational |
| `--iw-ring` | `#1E7CE8` | `#3B82F6` | Focus ring |

**Rules:**
1. Never hard-code hex in components — tokens only
2. Semantic colors carry meaning everywhere (verified receipt = healthy connector = same green)
3. Light-first, full dark mode via `.dark` class
4. Text on a tinted status fill uses `text-success-text`, `text-warning-text`, `text-danger-text`, or `text-info-text` (`--iw-*-text`). These meet WCAG AA (4.5:1) in light and dark themes; keep accent colors for dots, icons, and borders.

### Core — Primitives

Ordinary interactive primitives. No domain semantics.

| Component | Import | Notes |
|-----------|--------|-------|
| `Button` | `components/ui/button` | Variants: default, destructive, outline, secondary, ghost, link |
| `Badge` | `components/ui/badge` | Variants: default, secondary, destructive, outline, success, warning, error |
| `Card` | `components/ui/card` | Card, CardHeader, CardTitle, CardDescription, CardContent, CardFooter |
| `Input` | `components/ui/input` | Text input with focus ring |
| `Textarea` | `components/ui/textarea` | Multi-line input |
| `Select` | `components/ui/select` | Radix Select |
| `Checkbox` | `components/ui/checkbox` | Radix Checkbox |
| `Switch` | `components/ui/switch` | Radix Switch |
| `RadioGroup` | `components/ui/radio-group` | Radix RadioGroup |
| `Slider` | `components/ui/slider` | Radix Slider |
| `Tabs` | `components/ui/tabs` | Radix Tabs |
| `Dialog` | `components/ui/dialog` | Radix Dialog — modal |
| `AlertDialog` | `components/ui/alert-dialog` | Radix AlertDialog — confirmation |
| `Sheet` | `components/ui/sheet` | Radix Dialog as sheet — side panel |
| `Drawer` | `components/ui/drawer` | Vaul Drawer — bottom sheet |
| `Popover` | `components/ui/popover` | Radix Popover |
| `Tooltip` | `components/ui/tooltip` | Radix Tooltip |
| `HoverCard` | `components/ui/hover-card` | Radix HoverCard |
| `DropdownMenu` | `components/ui/dropdown-menu` | Radix DropdownMenu |
| `ContextMenu` | `components/ui/context-menu` | Radix ContextMenu |
| `Menubar` | `components/ui/menubar` | Radix Menubar |
| `NavigationMenu` | `components/ui/navigation-menu` | Radix NavigationMenu |
| `Command` | `components/ui/command` | cmdk Command palette |
| `Table` | `components/ui/table` | HTML table with styles |
| `Calendar` | `components/ui/calendar` | react-day-picker |
| `Carousel` | `components/ui/carousel` | embla-carousel |
| `Chart` | `components/ui/chart` | Recharts wrapper |
| `Accordion` | `components/ui/accordion` | Radix Accordion |
| `Collapsible` | `components/ui/collapsible` | Radix Collapsible |
| `Progress` | `components/ui/progress` | Radix Progress |
| `Skeleton` | `components/ui/skeleton` | Loading placeholder |
| `Avatar` | `components/ui/avatar` | Radix Avatar |
| `Separator` | `components/ui/separator` | Radix Separator |
| `ScrollArea` | `components/ui/scroll-area` | Radix ScrollArea |
| `Resizable` | `components/ui/resizable` | react-resizable-panels |
| `Toggle` | `components/ui/toggle` | Radix Toggle |
| `ToggleGroup` | `components/ui/toggle-group` | Radix ToggleGroup |
| `Breadcrumb` | `components/ui/breadcrumb` | Breadcrumb nav |
| `Pagination` | `components/ui/pagination` | Pagination controls |
| `Alert` | `components/ui/alert` | Alert banner |
| `Form` | `components/ui/form` | react-hook-form wrapper |
| `InputOTP` | `components/ui/input-otp` | OTP input |
| `Sidebar` | `components/ui/sidebar` | Sidebar primitives |
| `Sonner` | `components/ui/sonner` | Sonner toast |
| `AspectRatio` | `components/ui/aspect-ratio` | Radix AspectRatio |
| `StatusDot` | `core/status` | Dot indicator |
| `StatusPill` | `core/status` | Pill with dot. `contrast="aa"` opts into AA badge text; the default is unchanged |
| `CoreTable` | `core/table` | Spine table (48px rows) |
| `CommandBar` | `core/command-bar` | Command bar |

### Spine — Business Context

Fields, relationships, events, work and evidence — so any surface renders the same context the same way.

```
ENTITY → CONTEXT (changes, commitments, relationships, decisions, evidence)
       → WORK (open work, approvals, next actions)
```

| Component | Renders |
|-----------|---------|
| `EntityCard` / `EntityHeader` | Business entity with identity, type, health, owner + ContextSection/WorkSection slots |
| `Field` / `FieldGroup` | Labeled factual field (label + value, mono for data) |
| `EvidenceRef` / `EvidenceList` | Provenance: source, timestamp, confidence |
| `EventItem` / `EventTimeline` | Dated business event |
| `WorkItem` / `WorkList` | Work as coordination unit — status, allocation (human/twin/agent/system), due |
| `KPI` / `KPIGrid` | Named measurement with value, delta, target |

### Twin — Cognitive Grammar

Twin never appears as a standing panel. It appears **in context** through exactly five grammar elements.

| Component | Grammar | States |
|-----------|---------|--------|
| `TwinInvocation` / `TwinMark` | "Ask your Twin" / "Assign your Twin" controls | invoke / assign |
| `TwinContextAssembly` | What the Twin looked at ("Based on…") — bounded, inspectable | collapsed / expanded |
| `TwinProposalCard` | Recommendation with rationale and proposed work | proposed / accepted / dismissed |
| `TwinApprovalCard` | Consequential action awaiting governed approval | awaiting / approved / rejected |
| `TwinVerificationReceipt` | Execution result with verification + reconciliation | executed / verified / reconciled / failed |

**Rules:**
1. Twin output is always **attributed** (Twin mark) and **bounded** (visible context assembly)
2. Proposal is not authority: acceptance routes through Governance
3. Every executed action traces to a receipt (`executed → verified → reconciled`)
4. No floating chatbot. No persistent assistant column.

### Platform — Governance Surfaces

Connector, capability, grant, lifecycle and matrix states; banners; empty states; page headers; One Access shell.

| Component | Purpose |
|-----------|---------|
| `PlatformBadge` / `StatusBadge` / `HealthBadge` / `LifecycleBadge` / `GrantBadge` / `MatrixStateBadge` | Semantic state badges |
| `Banner` | Feedback banner (info/success/warning/destructive/policy) |
| `Panel` | Section panel with header |
| `EmptyState` | Empty state with action |
| `IconButton` | Icon-only button |
| `OneAccessHeader` / `OneAccessMark` / `PageHeader` | Shell headers |
| `AppShell` | Workbench app shell (sidebar + header + main) |

---

## Surfaces & Density

| Surface | App | Density |
|---------|-----|---------|
| Workbench | `apps/web` | Comfortable |
| Marketing | `apps/marketing` | Comfortable |
| Admin | `apps/admin` | Compact |
| One Access | `apps/auth`, `activation`, `connector`, `one-access-console` | Compact |
| Docs | `apps/docs` | Comfortable |

Surfaces select density and compose from the same layers. A surface may not ship its own token set, its own button, or its own brand color.

### Appearances

One token contract, two appearances. The default is the live appearance. The enterprise appearance is the Figma Make Design Language v2 (`SpineInnovTech/DesignSystem`, `libraries/design-system`). It has a slate shell bar, a neutral canvas, 4 px geometry and IBM Plex Sans. It redefines the same `--iw-*` tokens and adds nothing a component must know about.

```html
<html data-iw-appearance="enterprise">
```

| Surface | Appearance |
|---------|------------|
| Platform (`apps/platform`) | Enterprise. This is the pilot, starting with Integration Manager. |
| Everything else | Live default, until a surface's own two-screen comparison is approved. |

- Dark-mode values are the same in both appearances, so only light mode changes colour.
- Fonts belong to the application. Load IBM Plex Sans from `fonts/ibmplexsans` and set `--iw-font-sans` in the app.
- `bg-shell` and `text-shell-foreground` resolve in both appearances: navy by default, slate under enterprise.
- Two v2 values are darkened for WCAG AA text contrast. Link text uses `#0057D2`; muted text uses `#53687E`.

---

## Package Topology

- **Single package:** `@spineworkspace/design-system` (`packages/design-system`)
- `@spineworkspace/ui` — **deprecated** (merged here)
- `@spineworkspace/one-access-ui` — **deprecated** (platform components moved here)
- Consumers import from `@spineworkspace/design-system`, tokens via `@spineworkspace/design-system/styles.css`

---

## Acceptance Rules (enforced in review)

1. No hex/rgb literals in app components — tokens only
2. No new UI package may be created; extensions go into `@spineworkspace/design-system`
3. Twin components follow Twin Law — any persistent Twin panel is a contract violation
4. No layer names (L1/L2/…) in UI copy, routes, or component names
5. Governance states always use approval grammar, never plain buttons
6. Every consequential Twin action renders a verification receipt path
7. Naming: **SpineWorkspace** (company/platform), **SpineWorkspace** (product), **One Access** (access network surface)

---

## Showcase

Live showcase at `/design-system` — demonstrates every token, component, and pattern.

```bash
pnpm dev # then visit http://localhost:3000/design-system
```

---

## Typography

| Token | Value |
|-------|-------|
| `--iw-font-sans` | Atkinson Hyperlegible, Inter, system-ui |
| `--iw-font-display` | Fraunces, Georgia, serif — view titles, projection headers |
| `--iw-font-mono` | IBM Plex Mono, ui-monospace — IDs, receipts, hashes |
| Scale | 12 / 13 / 14 (body) / 16 / 20 / 24 px |
| Data | Always mono |

## Spacing, Radius, Elevation

- Spacing: 4px base grid (4/8/12/16/24/32/48)
- Radius: `--iw-radius: 8px`; sm 6px, lg 12px, full for pills
- Elevation: layered surfaces, not glass. Shadows: sm (cards), md (popovers), lg (dialogs)
- Density modes: `comfortable` (Workbench) and `compact` (platform/console)

## Motion

- 120–180ms ease-out for state changes; no decorative animation
- Respect `prefers-reduced-motion` globally

## Public brand asset mounts

Generated source distributions include the original assets below. Mount them at the indicated app public paths when using these components:

| Included file | Public path | Component |
|---|---|---|
| `src/assets/logo-primary.svg` | `/logo-primary.svg` | `LogoPrimary`, `LogoMark` |
| `src/assets/spine-logo-mark.png` | `/images/spine-logo-mark.png` | Legacy `SpineWorkspaceLogo` |

`PlatformFeatures` is a legacy product composition with a fixed customer route and remains available through `/legacy` and the compatibility root. It is excluded from `/primitives`.
