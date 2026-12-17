import { useEffect, useRef, useState, type ComponentType, type ReactNode } from "react";
import { Activity, Boxes, ClipboardCheck, Cloud, Cpu, KeyRound, LayoutDashboard, Network, ScrollText, ServerCog, type LucideIcon } from "lucide-react";
import type { ServiceManagementClient } from "./data/client";
import { ClientProvider } from "./data/context";
import { apiLabel } from "./data/http";
import { ObservationProvider } from "./data/observations";
import { NotifyProvider } from "./notify";
import { CloudflareScreen } from "./screens/Cloudflare";
import { ExecutionsScreen } from "./screens/Executions";
import { ModelsScreen } from "./screens/Models";
import { ObservationsScreen } from "./screens/Observations";
import { OverviewScreen } from "./screens/Overview";
import { ReadinessScreen } from "./screens/Readiness";
import { RunnersScreen } from "./screens/Runners";
import { SecretsScreen } from "./screens/Secrets";
import { ServicesScreen } from "./screens/Services";
import type { RouteId } from "./screens/shared";
import { TopologyScreen } from "./screens/Topology";
import { Mark } from "./ui";
import { hashPath, routeHref, RouteBaseProvider } from "./route";

type Route = { id: RouteId; label: string; icon: LucideIcon; screen: ComponentType };

const groups: { title: string; routes: Route[] }[] = [
  {
    title: "From the repository",
    routes: [
      { id: "overview", label: "Overview", icon: LayoutDashboard, screen: OverviewScreen },
      { id: "readiness", label: "Release checks", icon: ClipboardCheck, screen: ReadinessScreen },
      { id: "services", label: "Services", icon: ServerCog, screen: ServicesScreen },
      { id: "topology", label: "Topology", icon: Network, screen: TopologyScreen },
      { id: "runners", label: "Runners", icon: Boxes, screen: RunnersScreen },
    ],
  },
  {
    title: "Through the API",
    routes: [
      { id: "observations", label: "Observations", icon: Activity, screen: ObservationsScreen },
      { id: "cloudflare", label: "Cloudflare", icon: Cloud, screen: CloudflareScreen },
      { id: "models", label: "Models", icon: Cpu, screen: ModelsScreen },
      { id: "executions", label: "Executions", icon: ScrollText, screen: ExecutionsScreen },
      { id: "secrets", label: "Secrets", icon: KeyRound, screen: SecretsScreen },
    ],
  },
];
const routes = groups.flatMap((group) => group.routes);

function currentRoute(base: string): Route {
  const id = hashPath(base).split("/")[0];
  return routes.find((route) => route.id === id) ?? routes[0];
}

function useRoute(base: string): Route {
  const [route, setRoute] = useState(() => currentRoute(base));
  useEffect(() => {
    const change = () => setRoute(currentRoute(base));
    window.addEventListener("hashchange", change);
    return () => window.removeEventListener("hashchange", change);
  }, [base]);
  return route;
}

function ConnectionChip({ client }: { client: ServiceManagementClient }) {
  if (client.mode === "preview") return <span className="connection-chip" title="This build has no control-plane API"><i aria-hidden="true" />Preview: declarations only</span>;
  return <span className="connection-chip connection-api"><i aria-hidden="true" />API: {apiLabel(client.baseUrl ?? "")}</span>;
}

/** routeBase places the screens under a host route, e.g. "platform/services" inside Platform. */
export function App({ client, account, routeBase = "" }: { client: ServiceManagementClient; account?: ReactNode; routeBase?: string }) {
  const route = useRoute(routeBase);
  const href = (path: string) => routeHref(routeBase, path);
  const first = useRef(true);
  useEffect(() => {
    document.title = `${route.label}: Service Management`;
    if (first.current) { first.current = false; return; }
    window.scrollTo({ top: 0 });
    document.getElementById("main")?.focus({ preventScroll: true });
  }, [route]);
  const Screen = route.screen;
  return (
    <RouteBaseProvider value={routeBase}>
    <ClientProvider client={client}>
      <NotifyProvider>
        <ObservationProvider>
          <button type="button" className="skip-link" onClick={() => document.getElementById("main")?.focus()}>Skip to content</button>
          <div className="app">
            <header className="topbar">
              <a className="topbar-brand" href={href("overview")} aria-label="Service Management overview"><Mark /></a>
              <div className="session-tools"><ConnectionChip client={client} />{account}</div>
            </header>
            <nav className="sidebar" aria-label="Screens">
              {groups.map((group) => (
                <div key={group.title} className="nav-group">
                  <h2>{group.title}</h2>
                  <ul>
                    {group.routes.map((item) => {
                      const Icon = item.icon;
                      return <li key={item.id}><a href={href(item.id)} aria-current={item.id === route.id ? "page" : undefined}><Icon size={17} aria-hidden={true} />{item.label}</a></li>;
                    })}
                  </ul>
                </div>
              ))}
            </nav>
            <Screen key={route.id} />
          </div>
        </ObservationProvider>
      </NotifyProvider>
    </ClientProvider>
    </RouteBaseProvider>
  );
}
