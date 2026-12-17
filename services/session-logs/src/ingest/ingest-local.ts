/**
 * Local Session Log Ingestion Script
 *
 * Reads session logs from local sources and ingests them into D1/R2
 * Can be run locally with Miniflare or connected to real Cloudflare
 *
 * Usage:
 *   # Run with Miniflare (requires --local flag in wrangler.toml)
 *   npx wrangler dev --local
 *
 *   # Or run standalone with D1 binding
 *   node --loader ts-node/esm src/ingest/ingest-local.ts
 */

import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import { fileURLToPath } from "node:url";
import { syncSessionsToSupermemory } from "./supermemory-sync";

const __dirname = path.dirname(fileURLToPath(import.meta.url));

// =============================================================================
// Session Source Parsers
// =============================================================================

interface ParsedSession {
  id: string;
  source: string;
  date: string;
  datetime: string;
  timestamp: number;
  title: string;
  message_count: number;
  participants: string[];
  messages: Array<{
    role: string;
    content: string;
    timestamp?: string;
    message_id?: string;
    reasoning_content?: string;
    tool_calls?: unknown[];
  }>;
  raw_content?: string;
  metadata?: Record<string, unknown>;
}

/**
 * Parse Vibe CLI session from messages.jsonl
 */
function parseVibeSession(sessionPath: string): ParsedSession | null {
  const messagesPath = path.join(sessionPath, "messages.jsonl");
  const metaPath = path.join(sessionPath, "meta.json");

  if (!fs.existsSync(messagesPath)) {
    return null;
  }

  const dirName = path.basename(sessionPath);

  // Parse session ID from directory name: session_YYYYMMDD_HHMMSS_uuid
  const match = dirName.match(/^session_(\d{4})(\d{2})(\d{2})_(\d{2})(\d{2})(\d{2})_(.+)$/);
  if (!match) {
    console.warn(`Skipping unparseable Vibe session: ${dirName}`);
    return null;
  }

  const [, year, month, day, hour, min, sec] = match;
  const dateStr = `${year}-${month}-${day}`;
  const timeStr = `${hour}:${min}:${sec}`;
  const datetime = new Date(`${year}-${month}-${day}T${hour}:${min}:${sec}Z`);

  // Read messages
  const messagesJsonl = fs.readFileSync(messagesPath, "utf8");
  const messageLines = messagesJsonl.split("\n").filter((l) => l.trim());

  const messages: ParsedSession["messages"] = [];
  let firstMessage = "";
  let messageCount = 0;

  for (const line of messageLines) {
    try {
      const msg = JSON.parse(line);

      if (msg.role === "user" && msg.content && !firstMessage) {
        firstMessage = msg.content.substring(0, 200);
      }

      messages.push({
        role: msg.role,
        content: msg.content || "",
        timestamp: msg.timestamp || new Date().toISOString(),
        message_id: msg.message_id,
        reasoning_content: msg.reasoning_content,
        tool_calls: msg.tool_calls,
      });
      messageCount++;
    } catch {
      // Skip parse errors
    }
  }

  // Read metadata
  let metadata: Record<string, unknown> = {};
  if (fs.existsSync(metaPath)) {
    try {
      const metaContent = fs.readFileSync(metaPath, "utf8");
      metadata = JSON.parse(metaContent);
    } catch {
      // Skip parse errors
    }
  }

  return {
    id: dirName,
    source: "vibe",
    date: dateStr,
    datetime: datetime.toISOString(),
    timestamp: datetime.getTime(),
    title: firstMessage || dirName,
    message_count: messageCount,
    participants: ["user", "mistral-vibe"],
    messages,
    raw_content: messagesJsonl,
    metadata,
  };
}

/**
 * Parse ZCode session log
 */
function parseZCodeSession(filePath: string): ParsedSession | null {
  const content = fs.readFileSync(filePath, "utf8");
  const stat = fs.statSync(filePath);

  const fileName = path.basename(filePath);
  const match = fileName.match(/^zcode-(\d{4})-(\d{2})-(\d{2})\.jsonl$/);
  if (!match) {
    return null;
  }

  const [, year, month, day] = match;
  const dateStr = `${year}-${month}-${day}`;
  const datetime = new Date(`${year}-${month}-${day}T12:00:00Z`);

  // Count lines as messages
  const lines = content.split("\n").filter((l) => l.trim());
  const messageCount = lines.length;

  // Build messages array
  const messages: ParsedSession["messages"] = [];
  for (let i = 0; i < Math.min(lines.length, 100); i++) {
    // Only parse first 100 messages for metadata
    try {
      const msg = JSON.parse(lines[i]);
      messages.push({
        role: msg.role || "system",
        content: msg.content || lines[i],
        timestamp: msg.timestamp || datetime.toISOString(),
        message_id: msg.id || msg.message_id,
      });
    } catch {
      messages.push({
        role: "system",
        content: lines[i],
        timestamp: datetime.toISOString(),
      });
    }
  }

  return {
    id: fileName.replace(".jsonl", ""),
    source: "zcode",
    date: dateStr,
    datetime: datetime.toISOString(),
    timestamp: datetime.getTime(),
    title: `ZCode Session ${dateStr}`,
    message_count: messageCount,
    participants: ["user", "zcode"],
    messages,
    raw_content: content,
    metadata: {
      file_size: stat.size,
      line_count: lines.length,
    },
  };
}

/**
 * Parse Codex session
 */
function parseCodexSession(dirPath: string, dateStr: string): ParsedSession | null {
  const files = fs
    .readdirSync(dirPath)
    .filter((f) => !f.startsWith(".") && !f.endsWith(".DS_Store"));

  if (files.length === 0) {
    return null;
  }

  const stat = fs.statSync(dirPath);
  const datetime = new Date(stat.mtime);

  return {
    id: path.basename(dirPath),
    source: "codex",
    date: dateStr,
    datetime: datetime.toISOString(),
    timestamp: datetime.getTime(),
    title: path.basename(dirPath).replace(/-/g, " "),
    message_count: files.length,
    participants: ["user", "codex"],
    messages: [], // Codex sessions don't have standard message format
    metadata: {
      is_directory: true,
      file_count: files.length,
      modified_time: stat.mtime.toISOString(),
    },
  };
}

/**
 * Parse Devin memory file
 */
function parseDevinSession(filePath: string): ParsedSession | null {
  const content = fs.readFileSync(filePath, "utf8");
  const stat = fs.statSync(filePath);

  const fileName = path.basename(filePath);
  const match = fileName.match(/^(\d{4})-(\d{2})-(\d{2})\.md$/);
  const dateStr = match ? `${match[1]}-${match[2]}-${match[3]}` : "unknown";
  const datetime = new Date(stat.mtime);

  const lines = content.split("\n");
  const headers = lines.filter((l) => l.startsWith("#"));

  return {
    id: fileName.replace(".md", ""),
    source: "devin",
    date: dateStr,
    datetime: datetime.toISOString(),
    timestamp: datetime.getTime(),
    title: fileName.replace(".md", ""),
    message_count: headers.length,
    participants: ["devin", "agent"],
    messages: [],
    raw_content: content,
    metadata: {
      word_count: content.split(/\s+/).length,
      section_count: headers.length,
      is_brain: fileName === "BRAIN.md",
    },
  };
}

// =============================================================================
// Source Scanners
// =============================================================================

function scanVibeSessions(vibeDir: string): ParsedSession[] {
  if (!fs.existsSync(vibeDir)) {
    console.warn(`Vibe directory not found: ${vibeDir}`);
    return [];
  }

  const sessions: ParsedSession[] = [];
  const dirs = fs
    .readdirSync(vibeDir)
    .filter((d) => d.startsWith("session_") && fs.statSync(path.join(vibeDir, d)).isDirectory());

  for (const dir of dirs) {
    const sessionPath = path.join(vibeDir, dir);
    const parsed = parseVibeSession(sessionPath);
    if (parsed) {
      sessions.push(parsed);
      console.log(`Parsed Vibe session: ${parsed.id} (${parsed.message_count} messages)`);
    }
  }

  return sessions;
}

function scanZCodeSessions(zcodeDir: string): ParsedSession[] {
  if (!fs.existsSync(zcodeDir)) {
    console.warn(`ZCode directory not found: ${zcodeDir}`);
    return [];
  }

  const sessions: ParsedSession[] = [];

  // Scan log files
  const logDir = path.join(zcodeDir, "log");
  if (fs.existsSync(logDir)) {
    const files = fs.readdirSync(logDir).filter((f) => f.endsWith(".jsonl"));
    for (const file of files) {
      const parsed = parseZCodeSession(path.join(logDir, file));
      if (parsed) {
        sessions.push(parsed);
        console.log(`Parsed ZCode session: ${parsed.id} (${parsed.message_count} messages)`);
      }
    }
  }

  return sessions;
}

function scanCodexSessions(codexDir: string): ParsedSession[] {
  if (!fs.existsSync(codexDir)) {
    console.warn(`Codex directory not found: ${codexDir}`);
    return [];
  }

  const sessions: ParsedSession[] = [];
  const dateDirs = fs
    .readdirSync(codexDir)
    .filter(
      (d) => /^\d{4}-\d{2}-\d{2}$/.test(d) && fs.statSync(path.join(codexDir, d)).isDirectory()
    );

  for (const dateDir of dateDirs) {
    const datePath = path.join(codexDir, dateDir);
    const files = fs.readdirSync(datePath).filter((f) => !f.startsWith("."));

    for (const file of files) {
      const parsed = parseCodexSession(path.join(datePath, file), dateDir);
      if (parsed) {
        sessions.push(parsed);
        console.log(`Parsed Codex session: ${parsed.id}`);
      }
    }
  }

  return sessions;
}

function scanDevinSessions(devinDir: string): ParsedSession[] {
  if (!fs.existsSync(devinDir)) {
    console.warn(`Devin directory not found: ${devinDir}`);
    return [];
  }

  const sessions: ParsedSession[] = [];
  const files = fs.readdirSync(devinDir).filter((f) => f.endsWith(".md") && !f.startsWith("."));

  for (const file of files) {
    const parsed = parseDevinSession(path.join(devinDir, file));
    if (parsed) {
      sessions.push(parsed);
      console.log(`Parsed Devin session: ${parsed.id}`);
    }
  }

  return sessions;
}

// =============================================================================
// Main Ingestion Function
// =============================================================================

async function ingestAllSessions() {
  console.log("=== Session Logs Local Ingestion ===\n");

  const homeDir = process.env.HOME || os.homedir();
  const repoRoot = path.resolve(__dirname, "../../../..");

  // Define source paths
  const sources = [
    {
      name: "Vibe",
      dir: path.join(homeDir, ".vibe/logs/session"),
      parser: () => scanVibeSessions(path.join(homeDir, ".vibe/logs/session")),
    },
    {
      name: "ZCode",
      dir: path.join(repoRoot, "docs/zcode-sessions"),
      parser: () => scanZCodeSessions(path.join(repoRoot, "docs/zcode-sessions")),
    },
    {
      name: "Codex",
      dir: path.join(repoRoot, "docs/codex-sessions"),
      parser: () => scanCodexSessions(path.join(repoRoot, "docs/codex-sessions")),
    },
    {
      name: "Devin",
      dir: path.join(repoRoot, ".devin/memory"),
      parser: () => scanDevinSessions(path.join(repoRoot, ".devin/memory")),
    },
  ];

  const allSessions: ParsedSession[] = [];

  for (const source of sources) {
    console.log(`\nScanning ${source.name}...`);
    const sessions = source.parser();
    allSessions.push(...sessions);
    console.log(`  Found ${sessions.length} sessions`);
  }

  console.log(`\n=== Ingestion Summary ===`);
  console.log(`Total sessions parsed: ${allSessions.length}`);
  console.log(`Total messages: ${allSessions.reduce((sum, s) => sum + s.message_count, 0)}`);

  const bySource = allSessions.reduce(
    (acc, s) => {
      acc[s.source] = (acc[s.source] || 0) + 1;
      return acc;
    },
    {} as Record<string, number>
  );

  console.log(`\nBy source:`);
  for (const [source, count] of Object.entries(bySource)) {
    console.log(`  ${source}: ${count}`);
  }

  // Curated continuity sync (runtime invariant #16) — best-effort, only when
  // SUPERMEMORY_API_KEY is set; never ships raw transcripts.
  await syncSessionsToSupermemory(allSessions);

  return allSessions;
}

// =============================================================================
// Run
// =============================================================================

const sessions = await ingestAllSessions();

export {
  ingestAllSessions,
  scanVibeSessions,
  scanZCodeSessions,
  scanCodexSessions,
  scanDevinSessions,
};
export type { ParsedSession };
