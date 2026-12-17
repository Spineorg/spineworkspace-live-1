import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import type { SurfacePayload } from "@/lib/surfaces/types";
import { SurfaceView } from "./surface-view";

function payload(overrides: Partial<SurfacePayload> = {}): SurfacePayload {
  return {
    id: "queues",
    title: "Queues",
    description: "Dead letters and recovery.",
    state: "ok",
    observedAt: "2026-11-05T00:00:00.000Z",
    notices: [],
    metrics: [],
    fieldGroups: [],
    tables: [],
    evidence: [],
    ...overrides,
  };
}

describe("SurfaceView", () => {
  it("renders the surface title as the page heading", () => {
    const html = renderToStaticMarkup(<SurfaceView payload={payload()} />);
    expect(html).toContain("<h1");
    expect(html).toContain("Queues");
    expect(html).toContain("Dead letters and recovery.");
  });

  it("labels the surface state instead of implying success", () => {
    const unavailable = renderToStaticMarkup(
      <SurfaceView payload={payload({ state: "unavailable" })} />
    );
    expect(unavailable).toContain("unavailable");

    const notConfigured = renderToStaticMarkup(
      <SurfaceView payload={payload({ state: "not-configured" })} />
    );
    expect(notConfigured).toContain("not configured");
  });

  it("renders a table with a screen-reader caption and scoped column headers", () => {
    const html = renderToStaticMarkup(
      <SurfaceView
        payload={payload({
          tables: [
            {
              title: "Dead letters",
              columns: [
                { key: "id", label: "id", mono: true },
                { key: "stage", label: "stage" },
              ],
              rows: [{ id: "dl-1", stage: "promotion" }],
              emptyMessage: "No dead letters.",
              state: "ok",
            },
          ],
        })}
      />
    );

    expect(html).toContain("<caption");
    expect(html).toContain("Dead letters");
    expect(html).toContain('scope="col"');
    expect(html).toContain("dl-1");
    expect(html).toContain("promotion");
  });

  it("shows the empty message rather than a fabricated row when a source did not answer", () => {
    const html = renderToStaticMarkup(
      <SurfaceView
        payload={payload({
          tables: [
            {
              title: "Dead letters",
              columns: [{ key: "id", label: "id" }],
              rows: [],
              emptyMessage: "The dead-letter relation is not configured for this deployment.",
              state: "not-configured",
            },
          ],
        })}
      />
    );

    expect(html).toContain("not configured for this deployment");
    expect(html).not.toContain("<tbody></tbody>");
  });

  it("renders a null cell as an em dash, never as zero", () => {
    const html = renderToStaticMarkup(
      <SurfaceView
        payload={payload({
          tables: [
            {
              title: "Runs",
              columns: [{ key: "latency", label: "latency" }],
              rows: [{ latency: null }],
              emptyMessage: "none",
              state: "ok",
            },
          ],
        })}
      />
    );
    expect(html).toContain("—");
    expect(html).not.toContain(">0<");
  });

  it("renders notices and evidence provenance", () => {
    const html = renderToStaticMarkup(
      <SurfaceView
        payload={payload({
          notices: [
            {
              tone: "warning",
              title: "Partial read",
              body: "The admin service did not answer.",
            },
          ],
          evidence: [
            { source: "gateway:/ready", detail: "http 503", timestamp: "2026-11-05T00:00:00.000Z" },
          ],
        })}
      />
    );

    expect(html).toContain("Partial read");
    expect(html).toContain("The admin service did not answer.");
    expect(html).toContain("gateway:/ready");
  });

  it("renders metrics with their tone and hint", () => {
    const html = renderToStaticMarkup(
      <SurfaceView
        payload={payload({
          metrics: [
            { label: "Dead letters", value: "12", tone: "warning", hint: "last 24h" },
          ],
        })}
      />
    );
    expect(html).toContain("Dead letters");
    expect(html).toContain("12");
    expect(html).toContain("last 24h");
  });
});
