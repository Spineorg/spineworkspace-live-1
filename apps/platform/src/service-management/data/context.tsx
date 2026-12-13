import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from "react";
import type { Outcome, ServiceManagementClient } from "./client";

const ClientContext = createContext<ServiceManagementClient | null>(null);

export function ClientProvider({ client, children }: { client: ServiceManagementClient; children: ReactNode }) {
  return <ClientContext.Provider value={client}>{children}</ClientContext.Provider>;
}

export function useClient(): ServiceManagementClient {
  const client = useContext(ClientContext);
  if (!client) throw new Error("useClient needs a ClientProvider");
  return client;
}

/** Loads one outcome when the screen opens; `reload` reads it again. `outcome` is null while loading. */
export function useOutcome<T>(load: (client: ServiceManagementClient) => Promise<Outcome<T>>): { outcome: Outcome<T> | null; reloading: boolean; reload: () => void } {
  const client = useClient();
  const [outcome, setOutcome] = useState<Outcome<T> | null>(null);
  const [reloading, setReloading] = useState(false);
  const [version, setVersion] = useState(0);
  const loader = useRef(load);
  useEffect(() => { loader.current = load; });
  useEffect(() => {
    let current = true;
    setReloading(true);
    loader.current(client)
      .then((next) => { if (current) setOutcome(next); })
      .catch((error: unknown) => { if (current) setOutcome({ ok: false, gate: { state: "api_unavailable", reason: error instanceof Error ? error.message : "request_failed" } }); })
      .finally(() => { if (current) setReloading(false); });
    return () => { current = false; };
  }, [client, version]);
  const reload = useCallback(() => setVersion((value) => value + 1), []);
  return { outcome, reloading, reload };
}
