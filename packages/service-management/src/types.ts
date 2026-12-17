import type {
  DeploymentRunner,
  ServiceBlueprint,
  ServiceDescriptor,
  ServiceKind,
  ServiceLayer,
  ServiceManagementInventory,
  ServiceRelationship,
  WorkloadRunner,
} from "../../../contracts/service-management";

export type {
  DeploymentRunner,
  EndpointProbe,
  ProbeState,
  ServiceBlueprint,
  ServiceDependency,
  ServiceDescriptor,
  ServiceKind,
  ServiceLayer,
  ServiceManagementInventory,
  ServiceObservation,
  ServiceProbeResult,
  ServiceRelationship,
  WorkloadRunner,
} from "../../../contracts/service-management";

/** A declared service plus the Cloudflare Worker name its Wrangler file gives it, if any. */
export type ControlPlaneService = ServiceDescriptor & { workerName: string | null };

export type ControlPlaneInventory = Omit<ServiceManagementInventory, "services"> & { services: ControlPlaneService[] };

export type Runners = { deployment: DeploymentRunner[]; workload: WorkloadRunner[] };

export type TopologyNode = {
  id: string;
  layer: ServiceLayer | null;
  kind: ServiceKind | "external";
  workerName: string | null;
  inRepository: boolean;
};

export type TopologyEdge = {
  from: string;
  to: string;
  relationship: ServiceRelationship;
  source: "blueprint" | "service_binding";
};

export type Topology = { nodes: TopologyNode[]; edges: TopologyEdge[] };

/** Where probes go. `serviceUrl` returns the operator-configured base URL for a service, or null. */
export type ProbeEnv = { serviceUrl(id: string): string | null; production: boolean };

export type BlueprintSource = ServiceBlueprint["source"];
