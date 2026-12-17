import type { Metadata } from "next";
import { CumulativePlan } from "@/components/monitor/estate/cumulative-plan";

export const metadata: Metadata = {
  title: "Cumulative Plan — 10 Months to Workbench Complete | SpineWorkspace",
  description:
    "The full 10-month build record (5,390 commits, 13 apps, 50+ packages), published design system v1.0, 29-gap register, and the plan to complete the Human + AI Workbench.",
};

export default function CumulativePlanPage() {
  return <CumulativePlan />;
}
