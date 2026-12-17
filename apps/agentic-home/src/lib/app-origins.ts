import { compiledUrlBinding } from "@spineworkspace/config/runtime-url-binding";

/**
 * Other applications Agentic Home links to. The binding keys and fallbacks
 * match `apps/platform/lib/runtime-url-bindings.ts`, so every app resolves the
 * Workbench from the same configuration.
 */
const WORKSPACE_DOMAIN = compiledUrlBinding("SPINE_WORKSPACE_DOMAIN", "spineworkspace.com");

export const WORKBENCH_ORIGIN = compiledUrlBinding(
  "WEB_APP_URL",
  compiledUrlBinding("NEXT_PUBLIC_WEB_URL", `https://app.${WORKSPACE_DOMAIN}`),
);

/** A Human Workbench page, for example `workbenchHref("/workspace/twin")`. */
export function workbenchHref(path: `/${string}`): string {
  return `${WORKBENCH_ORIGIN.replace(/\/+$/, "")}${path}`;
}

export const PLATFORM_ORIGIN = compiledUrlBinding(
  "PLATFORM_ORIGIN",
  compiledUrlBinding(
    "NEXT_PUBLIC_PLATFORM_URL",
    compiledUrlBinding("NEXT_PUBLIC_PLATFORM_ORIGIN", `https://platform.${WORKSPACE_DOMAIN}`),
  ),
);

/** A Platform Console page, for example `platformHref("/")`. */
export function platformHref(path: `/${string}`): string {
  return `${PLATFORM_ORIGIN.replace(/\/+$/, "")}${path}`;
}
