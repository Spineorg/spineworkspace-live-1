import type { Metadata } from "next";
import { Banner, Button, PageHeader, Panel } from "@spineworkspace/design-system/primitives";

import { platformHref } from "@/lib/app-origins";

export const metadata: Metadata = {
  title: "Architecture — SpineWorkspace Platform",
  description: "This address does not publish the current platform map.",
};

/** A static illustration used to live here. It is not checked against running services. */
export default function ArchitecturePage() {
  return (
    <div className="min-h-dvh bg-background">
      <PageHeader
        title="Architecture diagram"
        description="This address keeps an old illustration. It is not the current platform map and it is not checked against running services."
        breadcrumb={
          <a href={platformHref("/")} className="hover:text-foreground">
            Console
          </a>
        }
      />
      <div className="space-y-4 px-4 py-4 lg:px-6">
        <Banner variant="info" title="Not a live inventory">
          The previous diagram was not read from the platform. Open the console for the surfaces
          that have an owner.
        </Banner>
        <Panel title="Open the console">
          <Button asChild variant="link" className="h-auto px-0">
            <a href={platformHref("/")}>SpineWorkspace Platform</a>
          </Button>
        </Panel>
      </div>
    </div>
  );
}
