import type { EntityDefinition } from "../types";

export const marketingEntities: EntityDefinition[] = [
  {
    type: "campaign",
    label: "Campaign",
    pluralLabel: "Campaigns",
    primaryField: "name",
    statusField: "status",
    fields: [
      { id: "name", type: "string", label: "Campaign Name" },
      {
        id: "status",
        type: "enum",
        label: "Status",
        enumValues: ["draft", "active", "paused", "completed"],
      },
      {
        id: "channel",
        type: "enum",
        label: "Channel",
        enumValues: ["email", "social", "paid", "organic", "events"],
      },
      { id: "budget", type: "currency", label: "Budget" },
      { id: "spend", type: "currency", label: "Spend" },
      { id: "leads", type: "number", label: "Leads Generated" },
    ],
  },
  {
    type: "content",
    label: "Content",
    pluralLabel: "Content",
    primaryField: "title",
    statusField: "status",
    fields: [
      { id: "title", type: "string", label: "Title" },
      {
        id: "type",
        type: "enum",
        label: "Type",
        enumValues: ["blog", "ebook", "video", "webinar", "case-study"],
      },
      {
        id: "status",
        type: "enum",
        label: "Status",
        enumValues: ["draft", "review", "published", "archived"],
      },
    ],
  },
];
