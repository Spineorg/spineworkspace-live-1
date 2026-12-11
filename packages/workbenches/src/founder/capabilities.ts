import type { CapabilityRef } from "../types";

export const founderCapabilities: CapabilityRef[] = [
  {
    id: "founder.brief.generate",
    label: "Generate Executive Brief",
    description: "AI-generated executive summary of company performance.",
    plane: "cognitive",
    governancePolicy: "allowed",
  },
  {
    id: "founder.decision.record",
    label: "Record Decision",
    description: "Record a key business decision.",
    plane: "tool",
    governancePolicy: "allowed",
    providerBinding: "spine.decision.create",
  },
  {
    id: "founder.board-deck.prepare",
    label: "Prepare Board Deck",
    description: "AI-assisted board meeting preparation.",
    plane: "cognitive",
    governancePolicy: "allowed",
  },
];
