import { Agent, callable } from "agents";
import type { Env } from "../types";
import {
  redactTriageText,
  synthesizeCollaborationBrief,
  type CollaborationBrief,
  type CollaborationMessage,
} from "./adaptive-intelligence-core";

export { synthesizeCollaborationBrief, type CollaborationBrief, type CollaborationMessage };

interface Collaboration {
  id: string;
  topic: string;
  status: "open" | "paused" | "complete";
  messages: CollaborationMessage[];
  created_at: string;
  updated_at: string;
}

interface CollaborationLogState {
  collaborations: Collaboration[];
  updated_at: string;
}

/**
 * Collaboration Log Agent
 * Lightweight multi-agent collaboration surface. Records threads between runtime
 * agents and summarizes outcomes into structured CollaborationBriefs.
 */
export class CollaborationLogAgent extends Agent<Env, CollaborationLogState> {
  initialState: CollaborationLogState = {
    collaborations: [],
    updated_at: new Date().toISOString(),
  };

  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    this.sql`
      CREATE TABLE IF NOT EXISTS collaborations (
        id TEXT PRIMARY KEY,
        topic TEXT,
        status TEXT,
        messages_json TEXT,
        created_at TEXT,
        updated_at TEXT
      )
    `;
  }

  @callable()
  async startCollaboration(params: { topic: string; with_agents?: string[] }) {
    const id = crypto.randomUUID();
    const now = new Date().toISOString();
    const collaboration: Collaboration = {
      id,
      topic: params.topic,
      status: "open",
      messages: [],
      created_at: now,
      updated_at: now,
    };

    this.sql`
      INSERT INTO collaborations (id, topic, status, messages_json, created_at, updated_at)
      VALUES (${id}, ${params.topic}, ${"open"}, ${JSON.stringify([])}, ${now}, ${now})
    `;

    this.setState({
      ...this.state,
      collaborations: [collaboration, ...this.state.collaborations].slice(0, 20),
      updated_at: now,
    });

    return { collaboration_id: id, status: "open" };
  }

  @callable()
  async sendMessage(params: {
    collaboration_id: string;
    from: string;
    to: string;
    message: string;
  }) {
    const now = new Date().toISOString();
    const { sanitized } = redactTriageText(params.message);
    const message: CollaborationMessage = {
      from: params.from,
      to: params.to,
      message: sanitized,
      sent_at: now,
    };

    const collab = this.state.collaborations.find((c) => c.id === params.collaboration_id);
    if (!collab) {
      return { error: "collaboration not found" };
    }

    const updated: Collaboration = {
      ...collab,
      messages: [...collab.messages, message],
      updated_at: now,
    };

    this.sql`
      UPDATE collaborations
      SET messages_json = ${JSON.stringify(updated.messages)}, updated_at = ${now}
      WHERE id = ${params.collaboration_id}
    `;

    const collaborations = this.state.collaborations.map((c) =>
      c.id === params.collaboration_id ? updated : c
    );
    this.setState({ ...this.state, collaborations, updated_at: now });

    return { sent: true, collaboration: updated };
  }

  @callable()
  async summarize(collaboration_id: string) {
    const collab = this.state.collaborations.find((c) => c.id === collaboration_id);
    if (!collab) {
      return { error: "collaboration not found" };
    }

    const messages = collab.messages.slice(-20);
    const brief = synthesizeCollaborationBrief(collab.topic, messages);
    const summary =
      messages.length === 0
        ? "No messages yet."
        : `Thread "${collab.topic}" (${messages.length} messages across ${brief.participants.join(", ")}): ${brief.decisions.length} decisions, ${brief.commitments.length} commitments, ${brief.risks.length} risks, ${brief.open_questions.length} open questions.`;

    return {
      collaboration_id,
      summary,
      message_count: messages.length,
      brief,
    };
  }

  @callable()
  async listCollaborations() {
    return { collaborations: this.state.collaborations.slice(0, 10) };
  }
}
