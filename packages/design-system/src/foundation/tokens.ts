/**
 * SpineWorkspace Design Language v1 — typed foundation tokens.
 * Canonical namespace mirrors src/foundation/tokens.css (--iw-*).
 */

export const iwTokens = {
  surface: {
    bgPrimary: "var(--iw-bg-primary)",
    bgSecondary: "var(--iw-bg-secondary)",
    bgCard: "var(--iw-bg-card)",
    bgElevated: "var(--iw-bg-elevated)",
    bgSunken: "var(--iw-bg-sunken)",
    bgHover: "var(--iw-bg-hover)",
  },
  border: {
    default: "var(--iw-border)",
    strong: "var(--iw-border-strong)",
    accent: "var(--iw-border-accent)",
  },
  text: {
    primary: "var(--iw-text-primary)",
    secondary: "var(--iw-text-secondary)",
    muted: "var(--iw-text-muted)",
    inverse: "var(--iw-text-inverse)",
  },
  action: {
    primary: "var(--iw-primary)",
    primaryHover: "var(--iw-primary-hover)",
    primarySoft: "var(--iw-primary-soft)",
  },
  status: {
    success: "var(--iw-success)",
    warning: "var(--iw-warning)",
    danger: "var(--iw-danger)",
    info: "var(--iw-info)",
    successSoft: "var(--iw-success-soft)",
    warningSoft: "var(--iw-warning-soft)",
    dangerSoft: "var(--iw-danger-soft)",
    infoSoft: "var(--iw-info-soft)",
  },
  radius: {
    sm: "var(--iw-radius-sm)",
    md: "var(--iw-radius)",
    lg: "var(--iw-radius-lg)",
  },
  font: {
    sans: "var(--iw-font-sans)",
    mono: "var(--iw-font-mono)",
  },
  slds: {
    brand: "var(--iw-slds-brand)",
    navy: "var(--iw-slds-navy)",
    canvas: "var(--iw-slds-canvas)",
    border: "var(--iw-slds-border)",
    text: "var(--iw-slds-text)",
  },
  mule: {
    blue: "var(--iw-mule-blue)",
    navy: "var(--iw-mule-navy)",
    experience: "var(--iw-layer-experience)",
    process: "var(--iw-layer-process)",
    system: "var(--iw-layer-system)",
  },
} as const;

export type IwTokens = typeof iwTokens;
