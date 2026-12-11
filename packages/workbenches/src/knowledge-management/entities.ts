import type { EntityDefinition } from "../types";

export const knowledgeManagementEntities: EntityDefinition[] = [
  {
    type: "article",
    label: "Article",
    pluralLabel: "Articles",
    primaryField: "title",
    statusField: "status",
    fields: [
      { id: "title", type: "string", label: "Title" },
      {
        id: "status",
        type: "enum",
        label: "Status",
        enumValues: ["draft", "review", "published", "archived"],
      },
      { id: "category", type: "string", label: "Category" },
      { id: "lastUpdated", type: "date", label: "Last Updated" },
    ],
  },
];
