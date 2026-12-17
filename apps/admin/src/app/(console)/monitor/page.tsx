import { redirect } from "next/navigation";

/** Monitor is Admin's read-only section (ADR-2026-11-26-05); it opens on the Estate Hub. */
export default function MonitorHome() {
  redirect("/monitor/estate");
}
