import type { Metadata } from "next";
import { EstateHub } from "@/components/monitor/estate/estate-hub";

export const metadata: Metadata = {
  title: "Estate Hub — All Workbenches | SpineWorkspace",
  description:
    "Unified catalog of all 30 SpineWorkspace surfaces — marketing, product, workbenches, and experiments. One place to find and use everything.",
};

export default function EstatePage() {
  return <EstateHub />;
}
