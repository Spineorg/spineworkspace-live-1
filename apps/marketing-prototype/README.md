# SpineWorkspace Marketing Site

A responsive React marketing site and linked Work dashboard for SpineWorkspace, with dedicated Home, Platform, Platform Services, Human Workbench, Solutions, Company, and delivery-control views.

## Run

```bash
npm install
npm run dev
```

## Build

```bash
npm run build
npm run preview
```

The production frontend is emitted to `dist/`. Routing uses hashes so every page remains reachable from a static preview without server-side rewrite rules.

## Appearance

The shared header includes System, Light, and Dark appearance controls on desktop and inside the mobile navigation. The preference is stored in this browser under `spineworkspace-appearance`; System follows subsequent OS appearance changes. An inline bootstrap applies the saved or system-resolved theme before first paint, and semantic OKLCH tokens keep every route and product preview consistent in both themes.

## Structure

- `src/components/` — shared brand shell, navigation, footer, calls to action, and product visuals
- `src/pages/` — the marketing pages, not-found route, and eight Work dashboard views
- `src/data/content.ts` — product narratives, workflows, capabilities, service offers, and solution definitions
- `src/data/dashboard.ts` — organization goals, KPI definitions, financial targets, quarterly pacing, action plans, linked workstreams, artifacts, launch gates, commercial targets, and source map
- `src/index.css` — OKLCH design tokens, responsive layouts, interaction states, and reduced-motion handling

## Work dashboard

Open `#/dashboard`. The dashboard provides project-wide search (Ctrl/Cmd+K), linked artifact downloads, workstream and area filters, list/grid views, CSV gate-register and KPI-register exports, the twelve-week and 2027 roadmap, commercial scenarios, and stable GitHub source links. The Goals & KPI view adds five organization objectives, a north-star activation definition, 17 KPI definitions, financial target calculations, quarterly funnel and customer pacing, a six-move action plan, and a management cadence. The artifact library also includes the Organization Connector & MCP Blueprint covering department tools, connector routes, registry and pool architecture, rollout phases, and acceptance criteria. Repository evidence and planning targets are labeled separately. Downloadable project artifacts are stored in `public/artifacts/`.

The application includes a web manifest, installable icons, and a production service worker. Navigation remains network-only; only loaded static scripts, styles, fonts, and images use runtime caching.

Product interface figures and KPI examples are explicitly labeled as illustrative. The site does not present sample records or metrics as live observations, and it does not publish planning targets or unresolved pricing. Contact and assessment actions open the configured email client; the assessment action pre-populates a structured brief and sends nothing until the user chooses to send it. Sign-in and console actions point to the canonical SpineWorkspace hosts.
