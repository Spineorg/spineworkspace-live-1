import { generateText, streamText } from "ai";
import type {
  ModelRequest,
  ModelResponse,
  ModelChunk,
  ModelRoute,
} from "@spineworkspace/contracts/infrastructure";
import {
  createAISDKLanguageModel,
  type ResolvedModelCredential,
} from "./ai-sdk-factory";

export interface UniversalGeneratorOptions {
  route: ModelRoute;
  credential?: ResolvedModelCredential;
}

function numberOrUndefined(value: unknown): number | undefined {
  return typeof value === "number" && Number.isFinite(value) ? value : undefined;
}

export class UniversalAISDKGenerator {
  private route: ModelRoute;
  private credential?: ResolvedModelCredential;

  constructor(options: UniversalGeneratorOptions) {
    this.route = options.route;
    this.credential = options.credential;
  }

  private prepareMessages(request: ModelRequest): {
    system?: string;
    messages?: Array<{ role: "user" | "assistant"; content: string }>;
    prompt?: string;
  } {
    let system = request.systemPrompt;
    const messages = request.messages;

    if (messages && messages.length > 0) {
      const systemParts: string[] = [];
      const nonSystem: Array<{ role: "user" | "assistant"; content: string }> = [];

      for (const m of messages) {
        if (m.role === "system") {
          systemParts.push(m.content);
        } else {
          nonSystem.push({ role: m.role as "user" | "assistant", content: m.content });
        }
      }

      if (systemParts.length > 0) {
        const uniqueParts: string[] = system ? [system.trim()] : [];
        for (const part of systemParts) {
          const trimmed = part.trim();
          if (trimmed && !uniqueParts.includes(trimmed)) {
            uniqueParts.push(trimmed);
          }
        }
        system = uniqueParts.join("\n\n");
      }

      return {
        system,
        messages: nonSystem.length > 0 ? nonSystem : undefined,
        prompt: nonSystem.length === 0 ? request.prompt : undefined,
      };
    }

    return {
      system,
      prompt: request.prompt,
    };
  }

  async generate(request: ModelRequest): Promise<ModelResponse> {
    const model = createAISDKLanguageModel(this.route, this.credential);
    const prepared = this.prepareMessages(request);

    const result = await generateText({
      model,
      system: prepared.system,
      ...(prepared.messages ? { messages: prepared.messages } : { prompt: prepared.prompt! }),
      maxOutputTokens: request.maxTokens,
      temperature: request.temperature,
      maxRetries: 0,
    });

    // Usage is reported only when the provider actually returned numbers.
    // A missing count stays missing; it is never coerced to zero.
    const rawUsage = result.usage as Record<string, unknown> | undefined;
    const inputCount = numberOrUndefined(rawUsage?.inputTokens ?? rawUsage?.promptTokens);
    const outputCount = numberOrUndefined(rawUsage?.outputTokens ?? rawUsage?.completionTokens);
    const totalCount = numberOrUndefined(rawUsage?.totalTokens);

    const usage =
      inputCount === undefined && outputCount === undefined && totalCount === undefined
        ? undefined
        : {
            ...(inputCount === undefined ? {} : { inputTokens: inputCount }),
            ...(outputCount === undefined ? {} : { outputTokens: outputCount }),
            ...(totalCount === undefined ? {} : { totalTokens: totalCount }),
          };

    let cost: number | undefined;
    if (this.route.cost_basis && (inputCount !== undefined || outputCount !== undefined)) {
      const inputCost = ((inputCount ?? 0) / 1_000_000) * (this.route.cost_basis.inputPerMillion ?? 0);
      const outputCost = ((outputCount ?? 0) / 1_000_000) * (this.route.cost_basis.outputPerMillion ?? 0);
      cost = inputCost + outputCost;
    }

    return {
      content: result.text,
      model: this.route.model_id,
      cached: false,
      provider: this.route.provider_id,
      ...(cost === undefined ? {} : { cost }),
      ...(usage === undefined ? {} : { usage }),
    };
  }

  async *stream(request: ModelRequest): AsyncIterable<ModelChunk> {
    const model = createAISDKLanguageModel(this.route, this.credential);
    const prepared = this.prepareMessages(request);

    const result = await streamText({
      model,
      system: prepared.system,
      ...(prepared.messages ? { messages: prepared.messages } : { prompt: prepared.prompt! }),
      maxOutputTokens: request.maxTokens,
      temperature: request.temperature,
      maxRetries: 0,
    });

    for await (const chunk of result.textStream) {
      yield {
        content: chunk,
        done: false,
      };
    }
    yield {
      content: "",
      done: true,
    };
  }
}
