import type { Metadata } from "next";

import { ScreenCatalogBrowser } from "@/components/screen-catalog/screen-catalog-browser";

export const metadata: Metadata = {
  title: "Screen catalog — Admin",
  description: "The S001–S400 screen registry and the app route that owns each screen.",
};

/**
 * Internal design registry. It moved here from the Platform Console, where every
 * organization member could read it (Pure Platform plan, step 3). Read-only.
 */
export default async function ScreenCatalogPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const query = await searchParams;
  const initialQuery = typeof query.q === "string" ? query.q : "";
  return <ScreenCatalogBrowser initialQuery={initialQuery} />;
}
