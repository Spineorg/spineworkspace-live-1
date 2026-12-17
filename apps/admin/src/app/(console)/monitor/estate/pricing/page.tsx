import type { Metadata } from "next";
import { PricingStrategy } from "@/components/monitor/estate/pricing-strategy";

export const metadata: Metadata = {
  title: "Pricing Strategy — Pay for Flow, Not Connectors | SpineWorkspace",
  description:
    "Planning notes for usage-based prices. This page does not sell a plan and does not start checkout.",
};

export default function PricingPage() {
  return <PricingStrategy />;
}
