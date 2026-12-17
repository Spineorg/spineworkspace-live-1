import type { Metadata } from "next";
import { CapabilityArchitecture } from "@/components/monitor/estate/capability-architecture";

export const metadata: Metadata = {
  title: "Capability Architecture — 13 Workbenches, One Shell | SpineWorkspace",
  description:
    "Common workbench shell with 13 role projections. Commercialize by AI capabilities — tool plane vs cognitive plane, packaged as tiers.",
};

export default function CapabilitiesPage() {
  return <CapabilityArchitecture />;
}
