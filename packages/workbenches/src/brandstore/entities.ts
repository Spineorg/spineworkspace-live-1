import type { EntityDefinition } from "../types";

export const brandstoreEntities: EntityDefinition[] = [
  {
    type: "asset",
    label: "Asset",
    pluralLabel: "Assets",
    primaryField: "name",
    statusField: "status",
    fields: [
      { id: "name", type: "string", label: "Asset Name" },
      {
        id: "type",
        type: "enum",
        label: "Type",
        enumValues: ["logo", "icon", "image", "video", "document", "template"],
      },
      {
        id: "status",
        type: "enum",
        label: "Status",
        enumValues: ["draft", "approved", "published", "archived"],
      },
    ],
  },
];
