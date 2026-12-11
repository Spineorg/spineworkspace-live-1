import { describe, expect, it } from "vitest";

import { RISK_CLASSES, type FederatedRiskClass } from "./contracts";
import {
  federatedToRiskClass,
  isFederatedWriteClass,
  isWriteRiskClass,
  riskClassToFederated,
} from "./risk-taxonomy";

const FEDERATED_CLASSES: readonly FederatedRiskClass[] = [
  "read",
  "draft",
  "internal_write",
  "external_write",
];

describe("risk taxonomy reconciliation (09 §4 FederatedRiskClass <-> RiskClass)", () => {
  it("maps FederatedRiskClass -> RiskClass totally and non-lossily", () => {
    expect(federatedToRiskClass("read")).toBe("read");
    expect(federatedToRiskClass("draft")).toBe("low");
    expect(federatedToRiskClass("internal_write")).toBe("medium");
    expect(federatedToRiskClass("external_write")).toBe("high");

    // Total: every federated class produces a valid, defined RiskClass.
    for (const federated of FEDERATED_CLASSES) {
      const mapped = federatedToRiskClass(federated);
      expect(RISK_CLASSES).toContain(mapped);
    }

    // Non-lossy: the four federated classes map to four distinct RiskClasses.
    const images = new Set(FEDERATED_CLASSES.map(federatedToRiskClass));
    expect(images.size).toBe(FEDERATED_CLASSES.length);
    // `critical` is never manufactured from a federated class.
    expect(images.has("critical")).toBe(false);
  });

  it("maps RiskClass -> FederatedRiskClass totally but lossily (high & critical collapse)", () => {
    expect(riskClassToFederated("read")).toBe("read");
    expect(riskClassToFederated("low")).toBe("draft");
    expect(riskClassToFederated("medium")).toBe("internal_write");
    expect(riskClassToFederated("high")).toBe("external_write");
    // LOSSY: critical is not distinguished from high on the federated axis.
    expect(riskClassToFederated("critical")).toBe("external_write");

    // Total across the frozen RiskClass set.
    for (const risk of RISK_CLASSES) {
      expect(FEDERATED_CLASSES).toContain(riskClassToFederated(risk));
    }
  });

  it("round-trips the shared and write classes through the non-lossy direction", () => {
    // FederatedRiskClass -> RiskClass -> FederatedRiskClass is identity because
    // the forward direction is injective.
    for (const federated of FEDERATED_CLASSES) {
      expect(riskClassToFederated(federatedToRiskClass(federated))).toBe(federated);
    }
  });

  it("classifies write vs read on both axes", () => {
    expect(isFederatedWriteClass("read")).toBe(false);
    expect(isFederatedWriteClass("draft")).toBe(true);
    expect(isFederatedWriteClass("internal_write")).toBe(true);
    expect(isFederatedWriteClass("external_write")).toBe(true);

    expect(isWriteRiskClass("read")).toBe(false);
    expect(isWriteRiskClass("low")).toBe(true);
    expect(isWriteRiskClass("critical")).toBe(true);
  });
});
