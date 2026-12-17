// Response shapes the screens read. Types only, so browser code can import them without server modules.
import type { SecretRefCheck, SecretRefState } from "../../secrets/src/index";

export type { SecretRefState };

export type ApiSecret = { name: string; purpose: string; usedBy: "cloudflare" | "models" };

export type SecretsView = {
  schemaVersion: "service-management.secrets.v1";
  source: "infisical";
  connection: SecretRefCheck["connection"];
  environment: string;
  projectConfigured: boolean;
  refs: (ApiSecret & { state: SecretRefState })[];
  checkedAt: string | null;
  note: string;
};
