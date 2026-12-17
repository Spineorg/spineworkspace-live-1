import type { Metadata } from "next";
import { CommercialPlaybook } from "@/components/monitor/estate/commercial-playbook";

export const metadata: Metadata = {
  title: "Commercial Playbook — Monetize Without Merging | SpineWorkspace",
  description:
    "Planning notes about recorded addresses. This page does not measure traffic or revenue and does not start a charge.",
};

export default function CommercialPage() {
  return <CommercialPlaybook />;
}
