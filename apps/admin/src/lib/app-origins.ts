import { compiledUrlBinding } from "@spineworkspace/config/runtime-url-binding";

/**
 * Other applications Monitor links to. Monitor serves only its own read-only
 * screens, so a link to Platform must carry Platform's configured origin; an
 * app-relative path would resolve against Monitor and 404. The binding keys and
 * fallbacks match `apps/platform/lib/runtime-url-bindings.ts`.
 */
const WORKSPACE_DOMAIN = compiledUrlBinding("SPINE_WORKSPACE_DOMAIN", "spineworkspace.com");

export const PLATFORM_ORIGIN = compiledUrlBinding(
  "PLATFORM_ORIGIN",
  compiledUrlBinding(
    "NEXT_PUBLIC_PLATFORM_URL",
    compiledUrlBinding("NEXT_PUBLIC_PLATFORM_ORIGIN", `https://platform.${WORKSPACE_DOMAIN}`),
  ),
);

/** A Platform Console page, for example `platformHref("/admin/billing")`. */
export function platformHref(path: `/${string}`): string {
  return `${PLATFORM_ORIGIN.replace(/\/+$/, "")}${path}`;
}

/** The Human Workbench, which owns sign-in, onboarding and domain work. */
export const WORKBENCH_ORIGIN = compiledUrlBinding(
  "WEB_APP_URL",
  compiledUrlBinding("NEXT_PUBLIC_WEB_URL", `https://app.${WORKSPACE_DOMAIN}`),
);

/** A Workbench page, for example `workbenchHref("/workspace/twin")`. */
export function workbenchHref(path: `/${string}`): string {
  return `${WORKBENCH_ORIGIN.replace(/\/+$/, "")}${path}`;
}

/** An absolute link for a page another app owns: absolute URLs pass through, paths open on the Platform Console. */
export function consoleOrAbsoluteHref(href: string): string {
  return /^https?:\/\//.test(href) ? href : platformHref(href as `/${string}`);
}
