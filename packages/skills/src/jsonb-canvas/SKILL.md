---
name: jsonb-canvas
description: >
  Canvas rendering of JSONB-defined block vocabulary. Every block is a live
  projection of the Spine. Editing writes back to source tables.
  CalloutBlock, KpiStrip, BarChartBlock, CardGrid, TwinPanelBlock, Table, LinkedSubpages.
license: MIT
metadata:
  author: spineworkspace
  version: "1.0.0"
  pack: canvas
---

# JSONB Canvas Skill

The canvas surface renders JSONB-defined blocks as React components.
Every block on the page is a live projection of the Spine. Editing here
writes back to the underlying tables, so the canvas never drifts from
the source of truth.

## When to Apply

Reference this skill when:

- Building canvas-based views for entities or departments
- Rendering JSONB block definitions as interactive UI
- Implementing the block vocabulary for workbench surfaces
- Creating departmental dashboards from Spine projections

## Block Vocabulary

### CalloutBlock

Alert/info/tip/critical callout with icon, border, and background styling.

```
Variants: info (blue), alert (amber), tip (green), critical (red)
Props: icon, border, background, content
```

### KpiStrip

Grid of KPI tiles with label, value, sub-text, and trend direction.

```
Layout: 2-col-mobile / 4-col-desktop
Props: label, value, subtext, trend (up/down/neutral)
```

### BarChartBlock

Horizontal bar chart with label, value, and max.

```
Type: horizontal
Props: label, value, max, color
```

### CardGrid

Grid of clickable entity cards with title, subtitle, tag, and meta.

```
Type: clickable_entity_cards
Props: title, subtitle, tag (with color), meta, onSelect
```

### TwinPanelBlock

Embedded Twin conversation panel — the Silent Twin's contextual response.

```
Mode: proposal_only
Props: agent memory, contextual response, entity_id
Behavior: Twin appears only when there is material value
```

### Table

Embedded table projection with sortable columns and click-to-select rows.

```
Type: sortable_projection
Props: columns, rows, onRowClick, selectedRow
```

### LinkedSubpages

Grid of navigable sub-page buttons with icons.

```
Type: navigation_grid
Props: icon, label, route, badge
```

### PoliciesPlaybooks

List of document links with badges.

```
Type: document_links
Props: badge, label, url
```

## Rendering Pipeline

```
JSONB block definitions (from Spine)
    ↓
CanvasSurface component
    ↓
Renders blocks in fixed layout order:
    1. Source apps strip
    2. Breadcrumbs
    3. Header (title, description, status)
    4. CalloutBlock
    5. KpiStrip
    6. BarChartBlock
    7. CardGrid
    8. Table
    9. TwinPanelBlock
    10. LinkedSubpages
    11. PoliciesPlaybooks
    ↓
User interacts → writes back to source tables
```

## JSONB Block Definition Format

```json
{
  "blocks": [
    {
      "type": "callout",
      "variant": "info",
      "content": "3 connectors need attention"
    },
    {
      "type": "kpi_strip",
      "items": [
        { "label": "Active Accounts", "value": "142", "trend": "up" },
        { "label": "At Risk", "value": "7", "trend": "down" },
        { "label": "Renewals This Month", "value": "12", "trend": "neutral" },
        { "label": "Open Tickets", "value": "23", "trend": "up" }
      ]
    },
    {
      "type": "bar_chart",
      "items": [
        { "label": "Sales", "value": 85, "max": 100 },
        { "label": "Support", "value": 62, "max": 100 },
        { "label": "Finance", "value": 91, "max": 100 }
      ]
    },
    {
      "type": "card_grid",
      "items": [
        { "title": "ACME Corp", "subtitle": "Enterprise", "tag": { "text": "At Risk", "color": "red" }, "meta": "Renewal in 30 days" }
      ]
    },
    {
      "type": "table",
      "columns": ["Name", "Status", "Owner", "Due"],
      "rows": [...]
    },
    {
      "type": "twin_panel",
      "entity_id": "spine_acct_1",
      "mode": "proposal_only"
    }
  ]
}
```

## Writeback

Every block supports writeback to source tables:

- KPI edits → update source metric table
- Card actions → trigger governed proposals
- Table row edits → update entity via Pipeline
- Twin proposals → governance approval flow

## Key Invariants

1. **Every block is a live Spine projection** — no static demo data in production
2. **Editing writes back to source tables** — canvas never drifts from truth
3. **Twin appears only on material value** — not a persistent panel
4. **Blocks are composable** — any surface can use any block type
5. **JSONB definitions are stored in Spine** — not hardcoded in frontend

## References

- `apps/web/components/projections/canvas-surface.tsx` — canvas rendering
- `apps/web/components/projections/entity-projection-view.tsx` — entity views
- `packages/contracts/src/surfaces/` — surface contracts
