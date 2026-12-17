/**
 * GENERATED FILE — do not edit. Regenerate with:
 *   node scripts/generate-mcp-routes.mjs
 * Source: config/capabilities/mcp-global.json (2026-09-18.freeze)
 * 47 proxiable HTTP upstreams, 43 skipped.
 */
export interface UpstreamRoute {
  endpoint: string;
  headers: Record<string, string>;
}

export const UPSTREAM_ROUTES: Record<string, UpstreamRoute> = {
  "github": {
    "endpoint": "https://api.githubcopilot.com/mcp/",
    "headers": {}
  },
  "devin": {
    "endpoint": "https://mcp.devin.ai/mcp",
    "headers": {
      "Authorization": "Bearer ${DEVIN_API_KEY}"
    }
  },
  "cloudflare-api": {
    "endpoint": "https://mcp.cloudflare.com/mcp",
    "headers": {}
  },
  "deepwiki": {
    "endpoint": "https://mcp.deepwiki.com/mcp",
    "headers": {}
  },
  "Perplexity": {
    "endpoint": "https://perplexity-mcp.spineworkspace.com/mcp",
    "headers": {
      "Authorization": "Bearer ${MCP_TUNNEL_TOKEN}"
    }
  },
  "apollo": {
    "endpoint": "https://mcp.apollo.io/mcp",
    "headers": {}
  },
  "cloudflare-agents": {
    "endpoint": "https://agents.cloudflare.com/mcp",
    "headers": {}
  },
  "cloudflare-ai-gateway": {
    "endpoint": "https://ai-gateway.mcp.cloudflare.com/mcp",
    "headers": {}
  },
  "cloudflare-audit-logs": {
    "endpoint": "https://auditlogs.mcp.cloudflare.com/mcp",
    "headers": {}
  },
  "cloudflare-bindings": {
    "endpoint": "https://bindings.mcp.cloudflare.com/mcp",
    "headers": {}
  },
  "cloudflare-browser": {
    "endpoint": "https://browser.mcp.cloudflare.com/mcp",
    "headers": {}
  },
  "cloudflare-builds": {
    "endpoint": "https://builds.mcp.cloudflare.com/mcp",
    "headers": {}
  },
  "cloudflare-casb": {
    "endpoint": "https://casb.mcp.cloudflare.com/mcp",
    "headers": {}
  },
  "cloudflare-containers": {
    "endpoint": "https://containers.mcp.cloudflare.com/mcp",
    "headers": {}
  },
  "cloudflare-dex": {
    "endpoint": "https://dex.mcp.cloudflare.com/mcp",
    "headers": {}
  },
  "cloudflare-dns-analytics": {
    "endpoint": "https://dns-analytics.mcp.cloudflare.com/mcp",
    "headers": {}
  },
  "cloudflare-docs": {
    "endpoint": "https://docs.mcp.cloudflare.com/mcp",
    "headers": {}
  },
  "cloudflare-logpush": {
    "endpoint": "https://logs.mcp.cloudflare.com/mcp",
    "headers": {}
  },
  "cloudflare-observability": {
    "endpoint": "https://observability.mcp.cloudflare.com/mcp",
    "headers": {}
  },
  "customer-io": {
    "endpoint": "https://mcp.customer.io/mcp",
    "headers": {}
  },
  "exa-code": {
    "endpoint": "https://mcp.exa.ai/mcp",
    "headers": {}
  },
  "figma": {
    "endpoint": "https://mcp.figma.com/mcp",
    "headers": {}
  },
  "gmail": {
    "endpoint": "https://gmailmcp.googleapis.com/mcp/v1",
    "headers": {}
  },
  "google-calendar": {
    "endpoint": "https://calendarmcp.googleapis.com/mcp/v1",
    "headers": {}
  },
  "google-chat": {
    "endpoint": "https://chatmcp.googleapis.com/mcp/v1",
    "headers": {}
  },
  "google-drive": {
    "endpoint": "https://drivemcp.googleapis.com/mcp/v1",
    "headers": {}
  },
  "hugging-face": {
    "endpoint": "https://huggingface.co/mcp",
    "headers": {}
  },
  "mailerlite": {
    "endpoint": "https://mcp.mailerlite.com/mcp",
    "headers": {}
  },
  "mcp-server-neon": {
    "endpoint": "https://mcp.neon.tech/mcp",
    "headers": {}
  },
  "mintlify": {
    "endpoint": "https://mcp.mintlify.com/mcp",
    "headers": {}
  },
  "mintlify-index": {
    "endpoint": "https://index.mintlify.com",
    "headers": {}
  },
  "notion": {
    "endpoint": "https://mcp.notion.com/mcp",
    "headers": {}
  },
  "openaiDeveloperDocs": {
    "endpoint": "https://developers.openai.com/mcp",
    "headers": {}
  },
  "unreal-engine": {
    "endpoint": "http://127.0.0.1:8000/mcp",
    "headers": {}
  },
  "web-reader": {
    "endpoint": "https://api.z.ai/api/mcp/web_reader/mcp",
    "headers": {
      "Authorization": "Bearer ${ZAI_API_KEY}"
    }
  },
  "web-search-prime": {
    "endpoint": "https://api.z.ai/api/mcp/web_search_prime/mcp",
    "headers": {
      "Authorization": "Bearer ${ZAI_API_KEY}"
    }
  },
  "zread": {
    "endpoint": "https://api.z.ai/api/mcp/zread/mcp",
    "headers": {
      "Authorization": "Bearer ${ZAI_API_KEY}"
    }
  },
  "spineworkspace-docs": {
    "endpoint": "https://docs.spineworkspace.com/mcp",
    "headers": {}
  },
  "iw-mcppool-http": {
    "endpoint": "http://127.0.0.1:3456/mcp",
    "headers": {}
  },
  "genspark": {
    "endpoint": "https://www.genspark.ai/api/mcp",
    "headers": {}
  },
  "SuperhumanDocs": {
    "endpoint": "https://docs.superhuman.com/apis/mcp",
    "headers": {}
  },
  "claude-code-docs": {
    "endpoint": "https://code.claude.com/docs/mcp",
    "headers": {}
  },
  "cloudflare-radar": {
    "endpoint": "https://radar.mcp.cloudflare.com/mcp",
    "headers": {}
  },
  "cloudflare-ai-search": {
    "endpoint": "https://autorag.mcp.cloudflare.com/mcp",
    "headers": {}
  },
  "cloudflare-graphql": {
    "endpoint": "https://graphql.mcp.cloudflare.com/mcp",
    "headers": {}
  },
  "vercel": {
    "endpoint": "https://mcp.vercel.com",
    "headers": {}
  },
  "supabase": {
    "endpoint": "https://mcp.supabase.com/mcp",
    "headers": {}
  }
};
