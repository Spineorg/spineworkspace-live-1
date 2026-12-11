import type { SignalDefinition } from "../types";

export const opsSignals: SignalDefinition[] = [
  {
    id: "system-down",
    label: "System Down",
    severity: "critical",
    source: "system.status = down",
    description: "System is down.",
    autoTriage: true,
  },
  {
    id: "security-alert",
    label: "Security Alert",
    severity: "critical",
    source: "security.alert.severity = critical",
    description: "Critical security alert detected.",
    autoTriage: true,
  },
  {
    id: "certificate-expiring",
    label: "Certificate Expiring",
    severity: "high",
    source: "certificate.expiresIn < 30 days",
    description: "Certificate expiring within 30 days.",
    autoTriage: true,
  },
  {
    id: "license-expiring",
    label: "License Expiring",
    severity: "medium",
    source: "license.expiresIn < 60 days",
    description: "Software license expiring within 60 days.",
  },
];
