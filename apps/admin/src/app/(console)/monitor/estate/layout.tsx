import type { ReactNode } from "react";
import { Banner } from "@spineworkspace/design-system/primitives";

export default async function EstateReferenceLayout({ children }: { children: ReactNode }) {
  return (
    <section>
      <div className="border-b border-border p-4">
        <Banner variant="warning" title="Planning reference.">
          These designs and example values are illustrative. They do not report live customers, revenue, integrations, or deployment readiness.
        </Banner>
      </div>
      {children}
    </section>
  );
}
