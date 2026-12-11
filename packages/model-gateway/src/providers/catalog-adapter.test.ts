import { describe, it, expect } from "vitest";
import {
  convertOpenRouterCatalog,
  convertWorkersAICatalog,
  convertStandardProviderCatalog,
} from "./catalog-adapter";

describe("catalog-adapter", () => {
  describe("convertOpenRouterCatalog", () => {
    it("preserves verbatim model IDs and detects free vs paid models", () => {
      const raw = {
        data: [
          {
            id: "meta-llama/llama-3.3-70b-instruct:free",
            name: "Llama 3.3 70B Instruct (free)",
            context_length: 131072,
            pricing: { prompt: "0", completion: "0" },
            architecture: { modality: "text->text" },
          },
          {
            id: "anthropic/claude-3.5-sonnet",
            name: "Anthropic: Claude 3.5 Sonnet",
            context_length: 200000,
            pricing: { prompt: "0.000003", completion: "0.000015" },
            architecture: { modality: "text+image->text" },
            supported_parameters: ["tools"],
          },
        ],
      };

      const routes = convertOpenRouterCatalog(raw, {
        tenantId: "t-1",
        workspaceId: "w-1",
      });

      expect(routes).toHaveLength(2);

      const freeRoute = routes.find((r) => r.model_id.includes(":free"));
      expect(freeRoute).toBeDefined();
      expect(freeRoute?.source_kind).toBe("platform_free");
      expect(freeRoute?.tier_class).toBe("free");
      expect(freeRoute?.cost_basis?.inputPerMillion).toBe(0);
      expect(freeRoute?.model_id).toBe("meta-llama/llama-3.3-70b-instruct:free");

      const paidRoute = routes.find((r) => r.model_id === "anthropic/claude-3.5-sonnet");
      expect(paidRoute).toBeDefined();
      expect(paidRoute?.source_kind).toBe("tenant_provider");
      expect(paidRoute?.driver_type).toBe("openai-compatible");
      expect(paidRoute?.capabilities).toContain("vision");
      expect(paidRoute?.capabilities).toContain("tools");
      expect(paidRoute?.cost_basis?.inputPerMillion).toBe(3);
      expect(paidRoute?.cost_basis?.outputPerMillion).toBe(15);
    });

    it("safely handles malformed catalog data without throwing", () => {
      expect(convertOpenRouterCatalog(null)).toEqual([]);
      expect(convertOpenRouterCatalog({})).toEqual([]);
      expect(convertOpenRouterCatalog({ data: [null, "invalid", {}] })).toEqual([]);
    });
  });

  describe("convertWorkersAICatalog", () => {
    it("converts Cloudflare Workers AI model list with platform_free source_kind", () => {
      const raw = {
        result: [
          {
            name: "@cf/meta/llama-3.3-70b-instruct",
            description: "Llama 3.3 70B Instruct",
          },
          {
            name: "@cf/deepseek-ai/deepseek-r1-distill-qwen-32b",
            description: "DeepSeek R1 Distill Qwen 32B",
          },
        ],
      };

      const routes = convertWorkersAICatalog(raw, { tenantId: "t-1" });
      expect(routes).toHaveLength(2);
      expect(routes[0].provider_id).toBe("cloudflare-workers-ai");
      expect(routes[0].source_kind).toBe("platform_free");
      expect(routes[1].capabilities).toContain("reasoning");
      expect(routes[1].model_id).toBe("@cf/deepseek-ai/deepseek-r1-distill-qwen-32b");
    });
  });

  describe("convertStandardProviderCatalog", () => {
    it("converts direct provider model catalogs (DeepSeek, Groq, Google, etc.)", () => {
      const rawDeepseek = {
        data: [
          {
            id: "deepseek-chat",
            context_window: 64000,
          },
          {
            id: "deepseek-reasoner",
            context_window: 64000,
          },
        ],
      };

      const routes = convertStandardProviderCatalog(
        "deepseek",
        "openai-compatible",
        rawDeepseek,
        {
          tenantId: "t-1",
          baseUrl: "https://api.deepseek.com",
        }
      );

      expect(routes).toHaveLength(2);
      expect(routes[0].driver_type).toBe("openai-compatible");
      expect(routes[0].base_url).toBe("https://api.deepseek.com");
      expect(routes[1].capabilities).toContain("reasoning");
      expect(routes[1].tier_class).toBe("frontier");
    });
  });
});
