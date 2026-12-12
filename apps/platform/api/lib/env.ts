import "dotenv/config";

function configuredValue(name: string): string {
  // Missing production configuration is reported through readiness and the
  // fail-closed persistence/identity stores, never by crashing module import.
  return process.env[name] ?? "";
}

export const env = {
  appId: configuredValue("APP_ID"),
  appSecret: configuredValue("APP_SECRET"),
  isProduction: process.env.NODE_ENV === "production",
  databaseUrl: configuredValue("DATABASE_URL"),
};
