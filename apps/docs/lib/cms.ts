export interface ChangelogEntry {
  id: string;
  version: string;
  title: string;
  date: string;
  description: string;
  summary: string;
  highlights?: string[];
  changes: { type: "feature" | "improvement" | "fix" | "breaking"; description: string }[];
}

export interface BlogPost {
  slug: string;
  title: string;
  summary: string;
  excerpt?: string;
  content: string;
  publishedAt: string;
  author: { name: string; avatar?: string };
  coverImage?: string;
  coverImagePublicId?: string;
  category?: string;
  readTime?: string;
  tags: string[];
}

export interface CaseStudy {
  id: string;
  slug?: string;
  title: string;
  company: string;
  summary: string;
  excerpt?: string;
  industry?: string;
  logoPublicId?: string;
  results: Array<string | { metric: string; value: string }>;
  publishedAt: string;
}

export const cms = {
  async getChangelogEntries(): Promise<ChangelogEntry[]> {
    return [
      {
        id: "1",
        version: "2.4.0",
        title: "Adaptive Spine Engine & OODA Invocations",
        date: "2026-08-01",
        description:
          "Introduced 18 domain workbenches, OODA contextual actions, and MCP runtime pool.",
        summary: "Major release expanding adaptive domain projections across all subdomains.",
        highlights: ["18 Subdomain Projections", "MCP Server Registry", "Zero-Trust Gateways"],
        changes: [
          {
            type: "feature",
            description:
              "Interactive Tool Capability Drawer with live JSON preview and policy gating.",
          },
          {
            type: "feature",
            description: "Contextual Action buttons for twin execution and Spine ingestion.",
          },
          {
            type: "improvement",
            description: "Reduced projection latency by 45% with cached graph index.",
          },
          {
            type: "fix",
            description: "Resolved multi-tenant profile isolation edge case in gateway routing.",
          },
        ],
      },
      {
        id: "2",
        version: "2.3.0",
        title: "Model Context Protocol (MCP) Integration",
        date: "2026-07-15",
        description: "Direct integration with Claude Desktop, ChatGPT plugins, and Cursor IDE.",
        summary: "Full support for bidirectional MCP tool discovery and execution.",
        highlights: ["MCP Stream Protocol", "Cursor Extension Support"],
        changes: [
          { type: "feature", description: "Native Claude MCP streaming server endpoint." },
          {
            type: "improvement",
            description: "Enhanced token management for LLM context windows.",
          },
        ],
      },
    ];
  },

  async getBlogPosts(): Promise<BlogPost[]> {
    return [
      {
        slug: "introducing-spineworkspace-spine",
        title: "Introducing the SpineWorkspace Adaptive Spine",
        summary: "How adaptive context projections solve enterprise AI data fragmentation.",
        content: "Enterprise AI needs structured operational context...",
        publishedAt: "2026-08-01",
        author: { name: "SpineWorkspace Team" },
        tags: ["Architecture", "AI", "Spine"],
      },
    ];
  },

  async getBlogPostBySlug(slug: string): Promise<BlogPost | null> {
    const posts = await this.getBlogPosts();
    return posts.find((p) => p.slug === slug) || posts[0] || null;
  },

  async getCaseStudies(): Promise<CaseStudy[]> {
    return [
      {
        id: "1",
        title: "Automating Cross-System Revenue Ops with Twin Subagents",
        company: "HyperScale AI",
        summary:
          "Unified Salesforce, Stripe, and BigQuery signals into a single governed pipeline.",
        results: ["10x faster reconciliation", "99.9% accuracy"],
        publishedAt: "2026-07-15",
      },
    ];
  },
};
