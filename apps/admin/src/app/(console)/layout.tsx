import type { ReactNode } from "react";
import { ConsoleShell } from "@/components/console-shell";
import { DenialScreen } from "@/components/denial-screen";
import { resolveOperatorForPage } from "@spineworkspace/operator-auth/server-session";

export const dynamic = "force-dynamic";

export default async function ConsoleLayout({ children }: { children: ReactNode }) {
  const resolution = await resolveOperatorForPage();
  if (!resolution.ok) return <DenialScreen denial={resolution} />;

  return (
    <ConsoleShell actor={resolution.actor} support={resolution.support}>
      {children}
    </ConsoleShell>
  );
}
