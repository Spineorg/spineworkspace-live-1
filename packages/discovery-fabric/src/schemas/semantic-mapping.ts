import { z } from "zod";

import { TOOL_CLASSIFICATION } from "../constants.ts";

/** Maps a discovered implementation surface to a semantic platform capability (or unclassified). */
export const semanticCapabilityMappingSchema = z
  .object({
    implementationId: z.string().min(1),
    implementationKind: z.enum(["tool", "mcp", "plugin", "skill", "agent", "model", "workflow"]),
    implementationName: z.string().min(1).optional(),
    semanticCapabilityId: z
      .string()
      .regex(/^[a-z][a-z0-9]*(\.[a-z][a-z0-9]*)+$/)
      .optional(),
    classification: z.enum([TOOL_CLASSIFICATION.MAPPED, TOOL_CLASSIFICATION.UNCLASSIFIED]),
    routable: z.boolean(),
    evidence: z.array(z.string()).optional(),
  })
  .strict()
  .superRefine((mapping, ctx) => {
    if (mapping.classification === TOOL_CLASSIFICATION.UNCLASSIFIED) {
      if (mapping.semanticCapabilityId) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: "unclassified tools must not declare semanticCapabilityId",
        });
      }
      if (mapping.routable) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: "unclassified tools remain unroutable",
        });
      }
    }
    if (mapping.classification === TOOL_CLASSIFICATION.MAPPED && !mapping.semanticCapabilityId) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: "mapped tools require semanticCapabilityId",
      });
    }
    if (mapping.routable) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: "D0 candidates are non-authoritative — routable must remain false until activation",
      });
    }
  });

export type SemanticCapabilityMapping = z.infer<typeof semanticCapabilityMappingSchema>;
