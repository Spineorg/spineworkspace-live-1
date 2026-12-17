import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { platformHref, workbenchHref } from "@/lib/app-origins";
import { ScreenCatalogBrowser } from "./screen-catalog-browser";

describe("ScreenCatalogBrowser", () => {
  it("opens a Console-owned screen on the Platform Console origin", () => {
    const html = renderToStaticMarkup(<ScreenCatalogBrowser initialQuery="S266" />);
    expect(html).toContain(`href="${platformHref("/admin/billing")}"`);
    expect(platformHref("/admin/billing")).toMatch(/^https:\/\/platform\.[^/]+\/admin\/billing$/);
  });

  it("opens a Workbench-owned screen on the Workbench origin", () => {
    const html = renderToStaticMarkup(<ScreenCatalogBrowser initialQuery="S392" />);
    expect(html).toContain(`href="${workbenchHref("/workspace/work/account-success")}"`);
    expect(workbenchHref("/workspace")).toMatch(/^https:\/\/app\.[^/]+\/workspace$/);
  });

  it("filters to the matching screen and leaves an unowned screen without a link", () => {
    const html = renderToStaticMarkup(<ScreenCatalogBrowser initialQuery="S393" />);
    expect(html).toContain("1 shown");
    expect(html).toContain("Missing service");
    expect(html).not.toContain("Open owning route");
  });
});
