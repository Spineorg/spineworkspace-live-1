import type { Metadata } from "next";
import { IntelligenceMemory } from "@/components/monitor/estate/intelligence-memory";

export const metadata: Metadata = {
  title: "Intelligence is Rented, Memory is Yours | SpineWorkspace",
  description:
    "Bring your own intelligence — OpenAI, Anthropic, Gemini. Spine keeps the memory. You own your business context forever, no matter which model you rent.",
};

export default function IntelligencePage() {
  return <IntelligenceMemory />;
}
