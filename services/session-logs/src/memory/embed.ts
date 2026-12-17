/**
 * Session Memory — Embeddings
 *
 * Workers AI text embeddings for semantic session recall.
 * Model: bge-base-en-v1.5 (768 dims) — must match the Vectorize index dims.
 */

const EMBEDDING_MODEL = "@cf/baai/bge-base-en-v1.5";

export interface EmbedEnv {
  AI: Ai;
}

/**
 * Build the text a session gets embedded as: title + summary + first user
 * message gives the best recall signal without embedding the whole transcript.
 */
export function sessionEmbedText(input: {
  title: string;
  summary?: string;
  firstMessage?: string;
  source: string;
}): string {
  return [`source:${input.source}`, input.title, input.summary ?? "", input.firstMessage ?? ""]
    .filter(Boolean)
    .join("\n")
    .slice(0, 4000); // bge context window guard
}

export async function embedText(env: EmbedEnv, text: string): Promise<number[]> {
  const res = await env.AI.run(EMBEDDING_MODEL, { text: [text] });
  const vec = (res as { data?: number[][] }).data?.[0];
  if (!vec?.length) throw new Error("embedding: empty result");
  return vec;
}
