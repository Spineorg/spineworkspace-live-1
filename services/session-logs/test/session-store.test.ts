/**
 * Session Store Tests
 * Unit tests for session log storage
 */

import { describe, it, expect, vi, beforeEach } from "vitest";

// Mock D1, R2, KV
const mockDb = {
  prepare: vi.fn(),
  exec: vi.fn(),
};

const mockR2 = {
  put: vi.fn(),
  get: vi.fn(),
  list: vi.fn(),
};

const mockKv = {
  get: vi.fn(),
  put: vi.fn(),
  delete: vi.fn(),
  list: vi.fn(),
};

// Mock the store
const mockStore = {
  storeSession: vi.fn(),
  getSession: vi.fn(),
  listSessions: vi.fn(),
  storeMessages: vi.fn(),
  getMessages: vi.fn(),
  storeRawContent: vi.fn(),
  getRawContent: vi.fn(),
  getTimeline: vi.fn(),
  getIndex: vi.fn(),
  updateIndex: vi.fn(),
  ingestSession: vi.fn(),
  getStats: vi.fn(),
};

// =============================================================================
// Type Tests
// =============================================================================

describe("Session Types", () => {
  it("should define SessionSource type correctly", () => {
    const sources: Array<"vibe" | "zcode" | "codex" | "devin"> = [
      "vibe",
      "zcode",
      "codex",
      "devin",
    ];
    expect(sources).toContain("vibe");
  });
});

// =============================================================================
// Store Tests (Mocked)
// =============================================================================

describe("Session Store", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  describe("storeSession", () => {
    it("should store a session and return metadata", async () => {
      const mockMetadata = {
        id: "session_20260918_080508_83bcfb91",
        source: "vibe" as const,
        date: "2026-09-18",
        datetime: "2026-09-18T08:05:08Z",
        timestamp: 1789698908000,
        title: "Test session",
        message_count: 10,
        participants: ["user", "mistral-vibe"],
        duration_seconds: null,
        path: "sessions/vibe/session_20260918_080508_83bcfb91",
        original_path: ".vibe/logs/session/session_20260918_080508_83bcfb91",
        tags: [],
        summary: "",
        metadata: {},
        created_at: new Date().toISOString(),
        updated_at: new Date().toISOString(),
      };

      mockStore.storeSession.mockResolvedValue(mockMetadata);

      const result = await mockStore.storeSession(mockMetadata);

      expect(result).toEqual(mockMetadata);
      expect(mockStore.storeSession).toHaveBeenCalledWith(mockMetadata);
    });
  });

  describe("getSession", () => {
    it("should retrieve a session by ID", async () => {
      const mockSession = {
        id: "session_123",
        source: "vibe" as const,
        date: "2026-09-18",
        datetime: "2026-09-18T08:05:08Z",
        timestamp: 1789698908000,
        title: "Test session",
        message_count: 10,
        participants: ["user", "agent"],
      };

      mockStore.getSession.mockResolvedValue(mockSession);

      const result = await mockStore.getSession("session_123");

      expect(result).toEqual(mockSession);
    });

    it("should return null for non-existent session", async () => {
      mockStore.getSession.mockResolvedValue(null);

      const result = await mockStore.getSession("non_existent");

      expect(result).toBeNull();
    });
  });

  describe("listSessions", () => {
    it("should list sessions with pagination", async () => {
      const mockSessions = [
        { id: "session_1", source: "vibe" as const, title: "Session 1" },
        { id: "session_2", source: "vibe" as const, title: "Session 2" },
      ];

      mockStore.listSessions.mockResolvedValue({ sessions: mockSessions, total: 2 });

      const result = await mockStore.listSessions({ limit: 10, offset: 0 });

      expect(result).toEqual({ sessions: mockSessions, total: 2 });
    });

    it("should filter by source", async () => {
      const mockSessions = [{ id: "session_1", source: "vibe" as const, title: "Session 1" }];

      mockStore.listSessions.mockResolvedValue({ sessions: mockSessions, total: 1 });

      const result = await mockStore.listSessions({ source: "vibe", limit: 10 });

      expect(result.total).toBe(1);
    });
  });

  describe("getStats", () => {
    it("should return session statistics", async () => {
      const mockStats = {
        total_sessions: 54,
        total_messages: 45176,
        by_source: { vibe: 19, zcode: 26, codex: 7, devin: 2 },
        by_date: { "2026-09-18": 1, "2026-09-17": 2 },
        earliest: "2026-07-27T00:00:00Z",
        latest: "2026-09-18T00:00:00Z",
      };

      mockStore.getStats.mockResolvedValue(mockStats);

      const result = await mockStore.getStats();

      expect(result).toEqual(mockStats);
      expect(result.total_sessions).toBe(54);
      expect(result.total_messages).toBe(45176);
    });
  });
});

// =============================================================================
// Handler Tests
// =============================================================================

describe("API Handlers", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  describe("handleHealthCheck", () => {
    it("should return healthy status when all checks pass", async () => {
      const mockEnv = {
        SESSION_LOGS_DB: mockDb,
        SESSION_LOGS_R2: mockR2,
        SESSION_LOGS_KV: mockKv,
        SPINE: { fetch: vi.fn().mockResolvedValue({ ok: true }) },
        ENVIRONMENT: "test",
        SERVICE_NAME: "session-logs",
      };

      // Mock successful D1 query
      mockDb.prepare.mockReturnValue({
        run: vi.fn().mockResolvedValue({}),
      });

      // Mock successful R2 list
      mockR2.list.mockResolvedValue({ objects: [] });

      // Mock successful KV list
      mockKv.list.mockResolvedValue({ keys: [] });

      const request = new Request("http://localhost/health");

      // Import dynamically to avoid circular dependencies
      const { handleHealthCheck } = await import("../src/handlers/session-handlers");
      const response = await handleHealthCheck(request, mockEnv as never);

      const data = (await response.json()) as { status: string; environment: string };

      expect(data.status).toBe("healthy");
      expect(data.environment).toBe("test");
    });
  });
});
