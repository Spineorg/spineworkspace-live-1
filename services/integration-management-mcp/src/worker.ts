import { timingSafeEqual } from "@spineworkspace/capability";
import app, { type Bindings as AppBindings } from "./index";

export interface Bindings extends AppBindings {
  /** Shared internal-service secret for direct internal HTTP calls.
   *  Secrets Store bindings resolve asynchronously — accept either the raw
   *  string (tests/plain secrets) or the SecretsStoreSecret handle. */
  SERVICE_SECRET?: string | { get(): Promise<string> };
}

const CAPABILITY_REGISTRY_PREFIX = "/api/v1/capability-registry";

async function isTrustedInternalRequest(request: Request, env: Bindings): Promise<boolean> {
  // A caller-controlled header is not proof of a private service invocation.
  const supplied = request.headers.get("x-service-secret");
  const expected =
    typeof env.SERVICE_SECRET === "string" ? env.SERVICE_SECRET : await env.SERVICE_SECRET?.get();
  return Boolean(expected && supplied && timingSafeEqual(supplied, expected));
}

export default {
  async fetch(request: Request, env: Bindings): Promise<Response> {
    const url = new URL(request.url);
    if (
      url.pathname.startsWith(CAPABILITY_REGISTRY_PREFIX) &&
      !(await isTrustedInternalRequest(request, env))
    ) {
      return Response.json({ error: "forbidden" }, { status: 403 });
    }

    return app.fetch(request, env);
  },
};
