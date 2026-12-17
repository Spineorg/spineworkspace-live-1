"use client";

import type React from "react";

import Navbar from "@/components/navbar";
import { EcosystemShell } from "@/components/ecosystem/ecosystem-shell";

export default function DocsLayout({ children }: { children: React.ReactNode }) {
  return (
    <div className="min-h-screen bg-background">
      <Navbar />
      <EcosystemShell section="docs">
        <main className="flex-1 overflow-auto">{children}</main>
      </EcosystemShell>
    </div>
  );
}
