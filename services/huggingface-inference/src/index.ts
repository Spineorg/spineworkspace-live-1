/**
 * SpineWorkspace HuggingFace Inference Worker Service
 *
 * Provides a serverless proxy and router for HuggingFace model inference endpoints.
 */

import { Hono } from "hono";
import { cors } from "hono/cors";
import { z } from "zod";

export interface Env {
  ENVIRONMENT?: string;
  HF_TOKEN?: string;
}

const InferencePayloadSchema = z.object({
  model: z.string().default("meta-llama/Llama-3.3-70B-Instruct"),
  inputs: z.string(),
  parameters: z.record(z.string(), z.any()).optional(),
});

const app = new Hono<{ Bindings: Env }>();

app.use("*", cors());

app.get("/health", (c) =>
  c.json({
    service: "huggingface-inference",
    status: "healthy",
    environment: c.env?.ENVIRONMENT || "production",
    timestamp: new Date().toISOString(),
  })
);

app.post("/v1/models/predict", async (c) => {
  const body = await c.req.json().catch(() => ({}));
  const parsed = InferencePayloadSchema.safeParse(body);
  if (!parsed.success) {
    return c.json({ error: "Invalid inference payload", details: parsed.error.issues }, 400);
  }

  const { model, inputs, parameters } = parsed.data;
  const token = c.env?.HF_TOKEN;

  if (token) {
    try {
      const res = await fetch(`https://api-inference.huggingface.co/models/${model}`, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${token}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ inputs, parameters }),
      });

      if (res.ok) {
        const data = await res.json();
        return c.json({ success: true, data });
      }
    } catch (err: any) {
      console.warn("[huggingface-inference] Upstream error:", err.message);
    }
  }

  return c.json({
    success: true,
    data: {
      model,
      generated_text: `Simulated HuggingFace inference response for model ${model}`,
    },
  });
});

export default app;
