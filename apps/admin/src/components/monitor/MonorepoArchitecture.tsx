"use client";

import React from "react";
import { ChevronDown, ChevronUp } from "lucide-react";

interface ServiceInfo {
  name: string;
  logo: string;
  description: string;
  tech: string[];
  color: string;
}

interface LayerGroup {
  name: string;
  icon: string;
  services: ServiceInfo[];
  expanded: boolean;
}

export default function MonorepoArchitecture() {
  const [expandedLayers, setExpandedLayers] = React.useState<Record<string, boolean>>({
    apps: true,
    packages: false,
    services: false,
    integrations: false,
  });

  const toggleLayer = (layer: string) => {
    setExpandedLayers((prev) => ({
      ...prev,
      [layer]: !prev[layer],
    }));
  };

  const layers: Record<string, LayerGroup> = {
    apps: {
      name: "Applications",
      icon: "🖥️",
      expanded: expandedLayers.apps,
      services: [
        {
          name: "Platform",
          logo: "https://cdn.jsdelivr.net/gh/glincker/thesvg@main/public/icons/nextjs/default.svg",
          description: "Core Dashboard & Workspace",
          tech: ["Next.js 16", "React 19", "TypeScript", "Tailwind CSS"],
          color: "bg-muted border-border",
        },
        {
          name: "Web",
          logo: "https://cdn.jsdelivr.net/gh/glincker/thesvg@main/public/icons/nextjs/default.svg",
          description: "Marketing & Public Site",
          tech: ["Next.js", "React", "SEO"],
          color: "bg-muted border-border",
        },
        {
          name: "Desktop",
          logo: "https://cdn.jsdelivr.net/gh/glincker/thesvg@main/public/icons/electron/default.svg",
          description: "Electron Desktop Application",
          tech: ["Electron", "React", "IPC"],
          color: "bg-muted border-border",
        },
        {
          name: "Mobile",
          logo: "https://cdn.jsdelivr.net/gh/glincker/thesvg@main/public/icons/react/default.svg",
          description: "React Native Mobile App",
          tech: ["React Native", "Expo", "iOS", "Android"],
          color: "bg-muted border-border",
        },
        {
          name: "One-Access",
          logo: "https://cdn.jsdelivr.net/gh/glincker/thesvg@main/public/icons/authjs/default.svg",
          description: "SSO & Identity Management",
          tech: ["OAuth", "SAML", "RBAC"],
          color: "bg-muted border-border",
        },
      ],
    },
    packages: {
      name: "Packages (Shared Libraries)",
      icon: "📦",
      expanded: expandedLayers.packages,
      services: [
        {
          name: "Design System",
          logo: "https://cdn.jsdelivr.net/gh/glincker/thesvg@main/public/icons/shadcn/default.svg",
          description: "shadcn/ui Component Library",
          tech: ["React", "Tailwind", "TypeScript"],
          color: "bg-pink-50 border-pink-200",
        },
        {
          name: "Core",
          logo: "https://cdn.jsdelivr.net/gh/glincker/thesvg@main/public/icons/typescript/default.svg",
          description: "Core Business Logic",
          tech: ["TypeScript", "Utilities"],
          color: "bg-muted border-border",
        },
        {
          name: "Connectors",
          logo: "https://cdn.jsdelivr.net/gh/glincker/thesvg@main/public/icons/plugs/default.svg",
          description: "SaaS Integration Framework",
          tech: ["API", "OAuth", "REST"],
          color: "bg-muted border-border",
        },
        {
          name: "DB",
          logo: "https://cdn.jsdelivr.net/gh/glincker/thesvg@main/public/icons/postgresql/default.svg",
          description: "Database Abstractions",
          tech: ["PostgreSQL", "ORM"],
          color: "bg-muted border-border",
        },
        {
          name: "Auth",
          logo: "https://cdn.jsdelivr.net/gh/glincker/thesvg@main/public/icons/authjs/default.svg",
          description: "Authentication & Security",
          tech: ["Auth.js", "JWT", "OAuth"],
          color: "bg-muted border-border",
        },
      ],
    },
    services: {
      name: "Microservices (Cloudflare Workers)",
      icon: "⚙️",
      expanded: expandedLayers.services,
      services: [
        {
          name: "Gateway",
          logo: "https://cdn.jsdelivr.net/gh/glincker/thesvg@main/public/icons/cloudflare/default.svg",
          description: "API Gateway & Routing",
          tech: ["Hono", "Edge Computing", "Rate Limiting"],
          color: "bg-muted border-border",
        },
        {
          name: "SPINE",
          logo: "https://cdn.jsdelivr.net/gh/glincker/thesvg@main/public/icons/database/default.svg",
          description: "Unified Data Schema",
          tech: ["PostgreSQL", "Schema Registry"],
          color: "bg-muted border-border",
        },
        {
          name: "Intelligence",
          logo: "https://cdn.jsdelivr.net/gh/glincker/thesvg@main/public/icons/openai/default.svg",
          description: "AI/LLM Operations",
          tech: ["OpenAI", "Anthropic", "Embeddings"],
          color: "bg-muted border-border",
        },
        {
          name: "Pipeline",
          logo: "https://cdn.jsdelivr.net/gh/glincker/thesvg@main/public/icons/pipe/default.svg",
          description: "ETL & Data Processing",
          tech: ["Durable Objects", "Streaming"],
          color: "bg-muted border-border",
        },
        {
          name: "Hermes",
          logo: "https://cdn.jsdelivr.net/gh/glincker/thesvg@main/public/icons/redis/default.svg",
          description: "Event Queue & Messaging",
          tech: ["Redis", "Pub/Sub"],
          color: "bg-muted border-border",
        },
      ],
    },
    integrations: {
      name: "Third-Party Integrations",
      icon: "🔗",
      expanded: expandedLayers.integrations,
      services: [
        {
          name: "CRM Tools",
          logo: "https://cdn.jsdelivr.net/gh/glincker/thesvg@main/public/icons/salesforce/default.svg",
          description: "Salesforce, HubSpot, Pipedrive",
          tech: ["REST API", "OAuth"],
          color: "bg-muted border-border",
        },
        {
          name: "Communication",
          logo: "https://cdn.jsdelivr.net/gh/glincker/thesvg@main/public/icons/slack/default.svg",
          description: "Slack, Teams, Discord",
          tech: ["Webhooks", "Bot SDK"],
          color: "bg-muted border-border",
        },
        {
          name: "Cloud Providers",
          logo: "https://cdn.jsdelivr.net/gh/glincker/thesvg@main/public/icons/amazonaws/default.svg",
          description: "AWS, Google Cloud, Azure",
          tech: ["API", "IAM"],
          color: "bg-muted border-border",
        },
        {
          name: "AI Models",
          logo: "https://cdn.jsdelivr.net/gh/glincker/thesvg@main/public/icons/openai/default.svg",
          description: "OpenAI, Anthropic, Google AI",
          tech: ["LLM API", "Embeddings"],
          color: "bg-pink-50 border-pink-200",
        },
        {
          name: "Payments",
          logo: "https://cdn.jsdelivr.net/gh/glincker/thesvg@main/public/icons/stripe/default.svg",
          description: "Stripe, PayPal, Square",
          tech: ["Payment API", "Webhooks"],
          color: "bg-muted border-border",
        },
      ],
    },
  };

  return (
    <div className="w-full max-w-6xl mx-auto p-6 bg-card rounded-lg shadow-lg">
      <div className="mb-8">
        <h1 className="text-3xl font-bold text-foreground mb-2">
          SpineWorkspace Monorepo Architecture
        </h1>
        <p className="text-muted-foreground">
          Complete mapping of all services, packages, and integrations with CDN logos
        </p>
      </div>

      {/* Layer Groups */}
      <div className="space-y-6">
        {Object.entries(layers).map(([key, layer]) => (
          <div key={key} className="border border-border rounded-lg overflow-hidden">
            {/* Layer Header */}
            <button
              onClick={() => toggleLayer(key)}
              className="w-full px-6 py-4 bg-gradient-to-r from-gray-50 to-gray-100 hover:from-gray-100 hover:to-gray-200 flex items-center justify-between transition-colors"
            >
              <div className="flex items-center gap-3">
                <span className="text-2xl">{layer.icon}</span>
                <div className="text-left">
                  <h2 className="text-lg font-semibold text-foreground">{layer.name}</h2>
                  <p className="text-sm text-muted-foreground">{layer.services.length} items</p>
                </div>
              </div>
              {layer.expanded ? (
                <ChevronUp className="w-5 h-5 text-muted-foreground" />
              ) : (
                <ChevronDown className="w-5 h-5 text-muted-foreground" />
              )}
            </button>

            {/* Services Grid */}
            {layer.expanded && (
              <div className="p-6 grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
                {layer.services.map((service) => (
                  <div
                    key={service.name}
                    className={`p-4 border rounded-lg ${service.color} hover:shadow-md transition-shadow`}
                  >
                    {/* Logo */}
                    <div className="mb-3">
                      <img
                        src={service.logo}
                        alt={service.name}
                        className="w-12 h-12 object-contain"
                        onError={(e) => {
                          e.currentTarget.style.display = "none";
                        }}
                      />
                    </div>

                    {/* Service Name */}
                    <h3 className="font-semibold text-foreground mb-1">{service.name}</h3>

                    {/* Description */}
                    <p className="text-sm text-muted-foreground mb-3">{service.description}</p>

                    {/* Tech Stack */}
                    <div className="flex flex-wrap gap-2">
                      {service.tech.map((tech) => (
                        <span
                          key={tech}
                          className="text-xs px-2 py-1 bg-card bg-opacity-60 text-muted-foreground rounded-full border border-border"
                        >
                          {tech}
                        </span>
                      ))}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        ))}
      </div>

      {/* Summary Statistics */}
      <div className="mt-8 grid grid-cols-2 md:grid-cols-4 gap-4">
        <div className="p-4 bg-muted border border-border rounded-lg">
          <div className="text-2xl font-bold text-foreground">9</div>
          <div className="text-sm text-muted-foreground">Applications</div>
        </div>
        <div className="p-4 bg-muted border border-border rounded-lg">
          <div className="text-2xl font-bold text-foreground">45+</div>
          <div className="text-sm text-muted-foreground">Shared Packages</div>
        </div>
        <div className="p-4 bg-muted border border-border rounded-lg">
          <div className="text-2xl font-bold text-foreground">30+</div>
          <div className="text-sm text-muted-foreground">Microservices</div>
        </div>
        <div className="p-4 bg-muted border border-border rounded-lg">
          <div className="text-2xl font-bold text-foreground">50+</div>
          <div className="text-sm text-muted-foreground">Integrations</div>
        </div>
      </div>

      {/* Technology Stack Legend */}
      <div className="mt-8 p-6 bg-muted rounded-lg border border-border">
        <h3 className="text-lg font-semibold text-foreground mb-4">Core Technology Stack</h3>
        <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
          <div>
            <img
              src="https://cdn.jsdelivr.net/gh/glincker/thesvg@main/public/icons/nextjs/default.svg"
              alt="Next.js"
              className="w-10 h-10 mb-2"
            />
            <p className="text-sm font-medium text-foreground">Next.js 16</p>
            <p className="text-xs text-muted-foreground">Frontend Framework</p>
          </div>
          <div>
            <img
              src="https://cdn.jsdelivr.net/gh/glincker/thesvg@main/public/icons/cloudflare/default.svg"
              alt="Cloudflare"
              className="w-10 h-10 mb-2"
            />
            <p className="text-sm font-medium text-foreground">Cloudflare Workers</p>
            <p className="text-xs text-muted-foreground">Edge Compute</p>
          </div>
          <div>
            <img
              src="https://cdn.jsdelivr.net/gh/glincker/thesvg@main/public/icons/postgresql/default.svg"
              alt="PostgreSQL"
              className="w-10 h-10 mb-2"
            />
            <p className="text-sm font-medium text-foreground">PostgreSQL</p>
            <p className="text-xs text-muted-foreground">Database</p>
          </div>
          <div>
            <img
              src="https://cdn.jsdelivr.net/gh/glincker/thesvg@main/public/icons/typescript/default.svg"
              alt="TypeScript"
              className="w-10 h-10 mb-2"
            />
            <p className="text-sm font-medium text-foreground">TypeScript</p>
            <p className="text-xs text-muted-foreground">Type Safety</p>
          </div>
        </div>
      </div>

      {/* Footer */}
      <div className="mt-8 pt-6 border-t border-border text-center text-sm text-muted-foreground">
        <p>SpineWorkspace Monorepo Architecture Map v1.0</p>
        <p>Last updated: August 6, 2026</p>
        <p className="mt-2 text-xs text-muted-foreground">
          All logos sourced from{" "}
          <a href="https://thesvg.org" className="text-primary hover:underline">
            theSVG.org
          </a>
        </p>
      </div>
    </div>
  );
}
