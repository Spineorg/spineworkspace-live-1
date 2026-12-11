import type { DomainManifest } from "../types";

export const productManifest: DomainManifest = {
  id: "product",
  title: "Product Workbench",
  subdomain: "product.spineworkspace.com",
  icon: "layers",
  color: { hex: "#0EA5E9", cssVar: "--iw-product" },
  canonicalDepartmentKey: "PRODUCT",
  description:
    "Product roadmap, feature management, user feedback, releases, and product analytics.",
};
