import app from "./index";
import { CapabilityRegistryUnavailableError } from "./integration-management-client";

// Runtime-only error policy. Keep the core Hono app independently testable,
// while ensuring authority-store outages are never reported as missing data or
// leaked as generic exceptions in the deployed worker.
app.onError((error, c) => {
  if (error instanceof CapabilityRegistryUnavailableError) {
    return c.json(
      {
        error: "capability_registry_unavailable",
        upstream_status: error.status,
      },
      503
    );
  }

  console.error("[govern] unhandled runtime error", error);
  return c.json({ error: "internal_error" }, 500);
});

export default app;
