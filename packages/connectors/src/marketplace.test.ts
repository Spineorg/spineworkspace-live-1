import { describe, expect, it } from "vitest";
import { VERIFIED_LIVE_READ_CONNECTOR_IDS, buildMarketplace } from "./marketplace";

describe("published marketplace", () => {
  it("claims a live read only for connectors on the verified list", () => {
    const apps = buildMarketplace({ spineNetwork: null, accelerators: [], mcpTools: [] }).external.apps;

    const claimed = apps.filter((app) => app.liveRead).map((app) => app.id);
    const verified = apps.map((app) => app.id).filter((id) => VERIFIED_LIVE_READ_CONNECTOR_IDS.includes(id));

    expect(claimed).toEqual(verified);
  });
});
