import { createContext, useCallback, useContext, useMemo, useState, type ReactNode } from "react";
import type { ControlPlaneService, ServiceObservation } from "@spineworkspace/service-management/inventory";
import { useNotify } from "../notify";
import { useClient, useOutcome } from "./context";
import type { Session } from "./client";

type ObservationContext = {
  /** Latest point-in-time observation per service, from probes run in this browser session only. */
  observations: Record<string, ServiceObservation>;
  lastProbeAt: string | null;
  probing: boolean;
  session: ReturnType<typeof useOutcome<Session>>;
  /** Only the API can authorize a probe. */
  canProbe: boolean;
  probe: (serviceId?: string) => Promise<void>;
};

const Observations = createContext<ObservationContext | null>(null);

export function ObservationProvider({ children }: { children: ReactNode }) {
  const client = useClient();
  const notify = useNotify();
  const session = useOutcome((source) => source.session());
  const canProbe = !session.reloading && session.outcome?.ok === true && session.outcome.data.canProbe;
  const [observations, setObservations] = useState<Record<string, ServiceObservation>>({});
  const [lastProbeAt, setLastProbeAt] = useState<string | null>(null);
  const [probing, setProbing] = useState(false);

  const probe = useCallback(async (serviceId?: string) => {
    if (!canProbe) return;
    setProbing(true);
    try {
      const outcome = await client.probe(serviceId);
      if (!outcome.ok) {
        notify(outcome.gate.state === "api_not_connected" ? "Probes run from the control-plane API, which this build isn't connected to." : "The control-plane API didn't run the probe.");
        return;
      }
      setObservations((current) => {
        const next = { ...current };
        for (const observation of outcome.data.observations) next[observation.serviceId] = observation;
        return next;
      });
      setLastProbeAt(outcome.data.probedAt);
      const configured = outcome.data.configuredCount;
      notify(configured === 0 ? "No service has an observation URL configured, so nothing was probed." : `Probed ${configured} configured service${configured === 1 ? "" : "s"}.`);
    } catch (error) {
      notify(error instanceof Error ? error.message : "The probe failed.");
    } finally {
      setProbing(false);
    }
  }, [client, notify, canProbe]);

  const value = useMemo(() => ({ observations, lastProbeAt, probing, session, canProbe, probe }), [observations, lastProbeAt, probing, session, canProbe, probe]);
  return <Observations.Provider value={value}>{children}</Observations.Provider>;
}

export function useObservations(): ObservationContext {
  const context = useContext(Observations);
  if (!context) throw new Error("useObservations needs an ObservationProvider");
  return context;
}

/** Declared services with any observation made in this session laid over their initial, unprobed state. */
export function withObservations(services: ControlPlaneService[], observations: Record<string, ServiceObservation>): ControlPlaneService[] {
  return services.map((service) => ({ ...service, observation: observations[service.id] ?? service.observation }));
}
