import { z } from "zod";

import { API_VERSION, FUNDAMENTAL_KINDS } from "./constants.ts";

const semverPattern = /^\d+\.\d+\.\d+(-[0-9A-Za-z.-]+)?(\+[0-9A-Za-z.-]+)?$/;

export const metadataSchema = z.object({
  id: z
    .string()
    .min(1)
    .regex(/^[a-z0-9][a-z0-9.-]*$/, "metadata.id must be lowercase stable id"),
  version: z
    .string()
    .regex(semverPattern, "metadata.version must be valid semver")
    .optional(),
  owner: z.string().min(1).optional(),
  labels: z.record(z.string(), z.string()).optional(),
});

const secretRefSchema = z.object({
  secretRef: z.string().min(1),
});

export function isSecretRefShape(value: unknown): boolean {
  return secretRefSchema.safeParse(value).success;
}

export const manifestEnvelopeSchema = z
  .object({
    apiVersion: z.literal(API_VERSION),
    kind: z.enum(FUNDAMENTAL_KINDS),
    metadata: metadataSchema,
    extends: z.array(z.string().min(1)).optional(),
    spec: z.record(z.string(), z.unknown()),
  })
  .strict();

export type FabricManifest = z.infer<typeof manifestEnvelopeSchema>;

export const kindSpecSchemas: Record<string, z.ZodType<Record<string, unknown>>> = {
  Environment: z
    .object({
      deploy: z.string().min(1),
      name: z.string().min(1).optional(),
      lane: z.string().optional(),
      domainRoot: z.string().min(1).optional(),
      environmentRef: z.string().optional(),
    })
    .passthrough(),
  Deployment: z
    .object({
      provider: z.string().min(1),
      wranglerEnv: z.string().min(1).optional(),
      workers: z.record(z.string(), z.string()).optional(),
    })
    .passthrough(),
  Service: z
    .object({
      hostTemplate: z.string().min(1).optional(),
      bindingName: z.string().optional(),
      workerNameFrom: z.string().optional(),
    })
    .passthrough(),
  Route: z
    .object({
      pattern: z.string().min(1),
      serviceRef: z.string().optional(),
      hostTemplate: z.string().optional(),
    })
    .passthrough(),
  Capability: z
    .object({
      /** Bootstrap: policy only. Provider bindings are Discovery Fabric + Spine activation. */
      policyRef: z.string().optional(),
    })
    .passthrough(),
  Connector: z
    .object({
      adapter: z.string().min(1).optional(),
      capabilityRefs: z.array(z.string()).optional(),
    })
    .passthrough(),
  MCPServer: z
    .object({
      transport: z.string().optional(),
      adapter: z.string().optional(),
      capabilityMappings: z.array(z.string()).optional(),
    })
    .passthrough(),
  Host: z
    .object({
      hostType: z.string().optional(),
      policyRef: z.string().optional(),
    })
    .passthrough(),
  Policy: z
    .object({
      capability: z.string().optional(),
      grants: z.record(z.string(), z.enum(["allow", "deny"])).optional(),
    })
    .passthrough(),
  Role: z
    .object({
      grants: z.array(z.string()).optional(),
    })
    .passthrough(),
  ConfigurationView: z
    .object({
      scope: z.object({
        level: z.enum(["base", "organization", "user"]),
        organizationId: z.string().min(1).optional(),
        userId: z.string().min(1).optional(),
      }),
    })
    .passthrough(),
};
