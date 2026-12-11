import { describe, expect, it } from "vitest";

import { normalizeGatewayPipelinePath } from "./gateway-path-normalize";

describe("normalizeGatewayPipelinePath", () => {
  it("maps Workbench BFF work POST to /v1/spine/work", () => {
    expect(normalizeGatewayPipelinePath("/api/v1/pipeline/v1/spine/work")).toBe("/v1/spine/work");
  });

  it("maps Workbench BFF signal canonical POST", () => {
    expect(normalizeGatewayPipelinePath("/api/v1/pipeline/v1/spine/signal/canonical")).toBe(
      "/v1/spine/signal/canonical"
    );
  });

  it("leaves native pipeline paths unchanged", () => {
    expect(normalizeGatewayPipelinePath("/v1/spine/work")).toBe("/v1/spine/work");
  });
});
