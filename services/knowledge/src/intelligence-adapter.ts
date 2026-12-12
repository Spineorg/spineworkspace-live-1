/**
 * Model provider adapter for knowledge-extraction intents.
 * Transport/model implementation lives here; Triage uses a semantic intent,
 * and never grants authority on the returned content.
 */
export async function completeStructuredText(
  systemPrompt: string,
  inputText: string,
  env: { OPENROUTER_API_KEY?: string }
): Promise<string> {
  if (!env.OPENROUTER_API_KEY) {
    throw new Error("MODEL_ROUTE_UNAVAILABLE: no configured intelligence adapter");
  }
  const response = await fetch("https://openrouter.ai/api/v1/chat/completions", {
    method: "POST",
    headers: {
      authorization: `Bearer ${env.OPENROUTER_API_KEY}`,
      "content-type": "application/json",
    },
    body: JSON.stringify({
      model: "openrouter/free",
      messages: [
        { role: "system", content: systemPrompt },
        { role: "user", content: inputText.slice(0, 8000) },
      ],
      max_tokens: 2000,
    }),
  });
  if (!response.ok) throw new Error(`MODEL_ROUTE_UNAVAILABLE: HTTP ${response.status}`);
  const data = await response.json() as {
    choices?: Array<{ message?: { content?: string | null } }>;
  };
  return data.choices?.[0]?.message?.content ?? "";
}
