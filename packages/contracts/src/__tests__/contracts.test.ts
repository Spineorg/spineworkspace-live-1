import { describe, it, expect } from "vitest";
import {
  allSurfaces,
  ProjectionIds,
  NavIds,
  Routes,
  spineAccessPlaneSurface,
  platformSurfaces,
  memoryContinuitySurface,
} from "../index";

describe("@spineworkspace/contracts", () => {
  describe("surfaces", () => {
    it("should export all surfaces", () => {
      expect(allSurfaces.length).toBeGreaterThan(0);
    });

    it("should include triage hub as first surface", () => {
      expect(allSurfaces[0].navId).toBe("chat");
      expect(allSurfaces[0].projectionId).toBe("platform.chat");
    });

    it("should include IW-Spine-Network after MCP Pool", () => {
      const mcpIndex = allSurfaces.findIndex((s) => s.navId === "mcp-pool");
      const spineIndex = allSurfaces.findIndex((s) => s.navId === "iw-spine-network");
      expect(spineIndex).toBe(mcpIndex + 1);
    });

    it("should include Spine Access Plane", () => {
      expect(spineAccessPlaneSurface).toBeDefined();
      expect(spineAccessPlaneSurface.projectionId).toBe("platform.spine-access-plane");
    });

    it("should export every declared Platform control surface", () => {
      expect(platformSurfaces.map((surface) => surface.navId)).toEqual([
        "integration-manager",
        "connector-marketplace",
        "activation-hub",
        "capability-manager",
        "mcp-pool",
        "ai-models",
        "knowledge",
        "memory-continuity",
        "automation",
        "pipelines",
        "governance",
        "observability",
      ]);
    });

    it("requires governance and human approval for durable memory promotion", () => {
      const promotion = memoryContinuitySurface.commands.find(
        (command) => command.commandId === "memory.promote"
      );

      expect(promotion).toMatchObject({
        authority: "human_approval",
        governanceRequired: true,
      });
    });

    it("all surfaces should have contractVersion", () => {
      allSurfaces.forEach((surface) => {
        expect(surface.contractVersion).toBeDefined();
        expect(surface.contractVersion).toMatch(/^\d+\.\d+\.\d+$/);
      });
    });

    it("all surfaces should have valid projectionId", () => {
      allSurfaces.forEach((surface) => {
        expect(surface.projectionId).toBeDefined();
        expect(surface.projectionId).toMatch(/^platform\.|^admin\./);
      });
    });

    it("all surfaces should have valid projectionVersion", () => {
      allSurfaces.forEach((surface) => {
        expect(surface.projectionVersion).toBeDefined();
        expect(surface.projectionVersion).toMatch(/^\d+\.\d+\.\d+$/);
      });
    });
  });

  describe("projection IDs", () => {
    it("should have chat projection ID", () => {
      expect(ProjectionIds.CHAT).toBe("platform.chat");
    });

    it("should have spine network projection ID", () => {
      expect(ProjectionIds.SPINE_NETWORK).toBe("platform.spine-network");
    });

    it("should have spine access plane projection ID", () => {
      expect(ProjectionIds.SPINE_ACCESS_PLANE).toBe("platform.spine-access-plane");
    });
  });

  describe("nav IDs", () => {
    it("should have chat nav ID", () => {
      expect(NavIds.CHAT).toBe("chat");
    });

    it("should have IW spine network nav ID", () => {
      expect(NavIds.IW_SPINE_NETWORK).toBe("iw-spine-network");
    });
  });

  describe("routes", () => {
    it("should have chat route", () => {
      expect(Routes.CHAT).toBe("/app/chat");
    });

    it("should have spine network route", () => {
      expect(Routes.IW_SPINE_NETWORK).toBe("/app/platform/spine-network");
    });
  });
});
