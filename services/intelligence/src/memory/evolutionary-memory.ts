import type { ModelGateway } from "@spineworkspace/contracts/infrastructure";
import { D1Database } from "@cloudflare/workers-types";

export interface EvolutionaryEvent {
  type:
    | "agent_log"
    | "session_summary"
    | "task_event"
    | "kanban_snapshot"
    | "plan_registry"
    | "knowledge_evolution";
  topicKey: string; // The canonical ID/slug for this chapter in the Book of Projects (e.g. "adaptive_resolver", "memory_architecture")
  topicTitle: string; // E.g., "Memory As Adaptive Resolver"
  tenantId: string;
  eventTitle: string; // E.g., "Seed Form", "Correction: Memory Is Cache"
  content: string; // The raw content/description of what happened
  metadata?: Record<string, any>;
  sessionSource?: string;
}

export interface IntelligenceEnv {
  D1: D1Database;
  AI: Ai; // Binding presence alone never authorizes model execution
  AI_SEARCH?: any; // AI Search Namespace (optional — semantic vector sink is guarded; write skips gracefully when absent)
  OPENAI_API_KEY?: string;
  resolveMemoryGateway?: (tenantId: string, intent: "memory-synthesis") => ModelGateway;
}

/**
 * Uploads high-level cognitive and execution states to AI Search as the Evolutionary Memory.
 * Strictly adheres to the Book of Projects / Concept Lineage Doctrine.
 */
export async function uploadEvolutionaryMemory(
  env: IntelligenceEnv,
  event: EvolutionaryEvent
): Promise<void> {
  const chapterId = `lineage_${event.topicKey}`;
  const now = new Date();
  const formattedDate = now.toISOString().split("T")[0]; // YYYY-MM-DD

  // 1. Fetch Existing Chapter from D1 (org_memory)
  let existingContent = "";
  let existingIterationCount = 0;

  {
    const existingRow = await env.D1.prepare(
      "SELECT content, metadata FROM org_memory WHERE id = ? AND tenant_id = ?"
    )
      .bind(chapterId, event.tenantId)
      .first();

    if (existingRow && existingRow.content) {
      existingContent = existingRow.content as string;
      // Very basic extraction of the iteration count
      const matches = [...existingContent.matchAll(/ITERATION (\d+)/g)];
      if (matches.length > 0) {
        existingIterationCount = Math.max(...matches.map((m) => parseInt(m[1])));
      }
    }
  }

  const nextIteration = existingIterationCount + 1;
  let newPreface = "";

  // Existing chapters require admitted intelligence; a failed synthesis is not a revision.
  if (existingContent) {
    const gateway = env.resolveMemoryGateway?.(event.tenantId, "memory-synthesis");
    if (!gateway) throw new Error("Activation required: memory synthesis model is unavailable");
    newPreface = await synthesizePreface(gateway, event.topicTitle, existingContent, event.content);
  } else {
    newPreface = `Initial event (not synthesized):\n\n${event.content.substring(0, 500)}`;
  }

  // 3. Construct the Concept Lineage Markdown
  const markdown = constructLineageMarkdown(
    event,
    chapterId,
    nextIteration,
    newPreface,
    existingContent,
    formattedDate
  );

  // 4. Dual-Write to D1 and AI Search

  // A. Write to D1 org_memory (Canonical Truth / Text Store)
  {
    const combinedMetadata = {
      type: event.type,
      topic_key: event.topicKey,
      topic_title: event.topicTitle,
      latest_iteration: nextIteration,
      updated_at: now.toISOString(),
      ...event.metadata,
    };

    // Governance contract: AI-synthesized lineage is not organizational truth.
    // It lands in the staging lane; only governed promotion may publish it.
    // (Founder Canon §26 — no AI-continuity inference becomes organizational
    // memory without Triage/Governance/governed write.)
    await env.D1.prepare(
      `
      INSERT INTO org_memory (id, tenant_id, category, title, content, governance_state, metadata, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, 'staging', ?, ?, ?)
      ON CONFLICT(id) DO UPDATE SET
        content = excluded.content,
        updated_at = excluded.updated_at,
        metadata = excluded.metadata
    `
    )
      .bind(
        chapterId,
        event.tenantId,
        "concept_lineage",
        event.topicTitle,
        markdown,
        JSON.stringify(combinedMetadata),
        now.toISOString(),
        now.toISOString()
      )
      .run();

    console.log(`[EvolutionaryMemory] Successfully persisted chapter ${chapterId} to D1.`);
  }

  // B. Write to AI Search (Semantic Vector Sink)
  if (env.AI_SEARCH) {
    try {
      const aiSearch = env.AI_SEARCH.get("spineworkspace-knowledge");
      if (aiSearch) {
        await aiSearch.items.upload(chapterId, markdown, {
          type: event.type,
          tenant_id: event.tenantId,
          topic_key: event.topicKey,
          title: event.topicTitle,
          iteration: nextIteration,
        });
        console.log(
          `[EvolutionaryMemory] Successfully uploaded chapter ${chapterId} to AI Search.`
        );
      }
    } catch (err: any) {
      console.error(
        `[EvolutionaryMemory] Failed to upload chapter ${chapterId} to AI Search:`,
        err.message
      );
    }
  }
}

/**
 * Synthesizes through the explicitly admitted memory intelligence route.
 */
async function synthesizePreface(
  gateway: ModelGateway,
  title: string,
  existingContent: string,
  newEvent: string
): Promise<string> {
  const prompt = `You are the SpineWorkspace Memory Compiler.
You manage the "Book of Projects", maintaining the Evolutionary Memory of the organization.
You are given an existing Chapter (with its history) and a NEW Event that just occurred.

Your ONLY job is to write a NEW Preface/Overview for the chapter.
The Preface must synthesize the old context with the new development.
Do NOT output the raw new event or the old iterations. Output ONLY the new 2-4 paragraph overview that summarizes the current, evolving state of this topic.

TOPIC: ${title}

--- EXISTING CHAPTER CONTENT ---
${existingContent.substring(0, 3000)}

--- NEW EVENT TO INTEGRATE ---
${newEvent.substring(0, 1500)}

Please write the updated overview/preface now (output just the text):`;

  const result = await gateway.generate({ prompt, maxTokens: 800 });
  if (!result.content?.trim()) throw new Error("Model returned no memory synthesis");
  return result.content.trim();
}

/**
 * Assembles the Concept Lineage document strictly adhering to the formatting rules.
 */
function constructLineageMarkdown(
  event: EvolutionaryEvent,
  _chapterId: string,
  nextIteration: number,
  newPreface: string,
  existingContent: string,
  formattedDate: string
): string {
  // If this is the very first pass
  if (nextIteration === 1) {
    return `Concept Lineage — ${event.topicTitle}

First written: ${formattedDate}
Type: ${event.type}
Session source: ${event.sessionSource || "N/A"}

This file grows. Iterations are never removed. Each layer is permanent.

CONCEPT: ${event.topicTitle}

--- OVERVIEW (LATEST SYNTHESIS) ---
${newPreface}

ITERATION 1 — ${event.eventTitle}

Date: ${formattedDate}
Source: ${event.sessionSource || "system"}

${event.content}

CURRENT SETTLED FORM (as of ${formattedDate})
(See Overview above)

FUTURE ITERATIONS
(add below as this concept evolves — never delete above layers)
`;
  }

  // If evolving an existing chapter, we inject the new preface at the top, and append the new iteration at the bottom (before FUTURE ITERATIONS).
  // 1. Strip the old OVERVIEW
  let modifiedHistory = existingContent;
  const overviewRegex = /--- OVERVIEW \(LATEST SYNTHESIS\) ---[\s\S]*?(?=ITERATION 1)/;
  if (overviewRegex.test(modifiedHistory)) {
    modifiedHistory = modifiedHistory.replace(
      overviewRegex,
      `--- OVERVIEW (LATEST SYNTHESIS) ---\n${newPreface}\n\n`
    );
  } else {
    // If it didn't have the overview section, insert it before ITERATION 1
    modifiedHistory = modifiedHistory.replace(
      "CONCEPT: " + event.topicTitle + "\n",
      `CONCEPT: ${event.topicTitle}\n\n--- OVERVIEW (LATEST SYNTHESIS) ---\n${newPreface}\n\n`
    );
  }

  // 2. Append the new iteration right before "CURRENT SETTLED FORM" or "FUTURE ITERATIONS"
  const newIterationBlock = `\nITERATION ${nextIteration} — ${event.eventTitle}\n\nDate: ${formattedDate}\nSource: ${event.sessionSource || "system"}\n\n${event.content}\n`;

  if (modifiedHistory.includes("CURRENT SETTLED FORM")) {
    modifiedHistory = modifiedHistory.replace(/(?=CURRENT SETTLED FORM)/, newIterationBlock + "\n");
  } else if (modifiedHistory.includes("FUTURE ITERATIONS")) {
    modifiedHistory = modifiedHistory.replace(/(?=FUTURE ITERATIONS)/, newIterationBlock + "\n");
  } else {
    modifiedHistory += "\n" + newIterationBlock;
  }

  return modifiedHistory;
}
