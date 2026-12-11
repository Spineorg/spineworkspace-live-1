import { z } from "zod";
import { provisioningBindingProjectionSchema } from "./universal-provisioning";
const receipt = z.object({
  eventId: z.string().regex(/^[a-f0-9]{64}$/),
  eventHash: z.string().regex(/^[a-f0-9]{64}$/),
  canonicalId: z.string().min(1),
  entityVersion: z.number().int().positive(),
  projectionVersion: z.number().int().positive(),
  committedAt: z.string().datetime(),
});
export const personalActivation = z
  .object({
    id: z.string().uuid(),
    grantId: z.string().uuid(),
    workId: z.string().min(1),
    companyId: z.string().regex(/^[1-9][0-9]{0,19}$/),
    portalId: z.string().regex(/^[1-9][0-9]{0,19}$/),
    state: z.enum(["pending", "preparing", "queued", "delivery_unconfirmed", "verified"]),
    createdAt: z.string(),
    updatedAt: z.string(),
    receipt: receipt.nullable(),
  })
  .refine((value) => (value.state === "verified") === (value.receipt !== null), {
    message: "verified_intake_requires_receipt",
  });
export type PersonalActivation = z.infer<typeof personalActivation>;
export const personalActivationEvidence = z.object({
  scope: z.object({
    tenantId: z.string().min(1),
    workspaceId: z.string().min(1),
    actorId: z.string().min(1),
  }),
  activations: z.array(personalActivation).max(100),
  provisioningBindings: z.array(provisioningBindingProjectionSchema).max(100).optional(),
});
export function parsePersonalActivationEvidence(value: unknown) {
  const result = personalActivationEvidence.safeParse(value);
  return result.success ? result.data : null;
}
