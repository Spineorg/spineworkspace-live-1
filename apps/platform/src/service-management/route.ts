import { createContext, useContext } from "react";

// Service Management keeps its screen in the URL hash. Standalone, a screen is #/<path>.
// Embedded in Platform it sits under Platform's own module route, #/<base>/<path>, so
// Platform's router keeps showing the module while these screens navigate.
const RouteBase = createContext("");
export const RouteBaseProvider = RouteBase.Provider;

const trim = (value: string) => value.replace(/^\/+|\/+$/g, "");

/** The screen path of the current hash below `base`; empty when the hash is outside it. */
export function hashPath(base: string, hash = window.location.hash): string {
  const path = hash.replace(/^#\/?/, "");
  const root = trim(base);
  if (!root) return path;
  if (path === root) return "";
  return path.startsWith(root + "/") ? path.slice(root.length + 1) : "";
}

export function routeHref(base: string, path: string): string {
  const root = trim(base);
  return `#/${root ? root + "/" : ""}${path.replace(/^\/+/, "")}`;
}

export function useRouteBase(): string {
  return useContext(RouteBase);
}

export function useRouteHref(): (path: string) => string {
  const base = useRouteBase();
  return (path) => routeHref(base, path);
}
