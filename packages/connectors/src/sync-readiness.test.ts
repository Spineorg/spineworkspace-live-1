import { beforeEach, expect, it, vi } from "vitest";
const github = vi.hoisted(() => ({
  listRepos: vi.fn(),
  listIssues: vi.fn(),
  listPullRequests: vi.fn(),
  listCommits: vi.fn(),
}));
vi.mock("./project-management/github", () => ({ createGitHubConnector: () => github }));
import { syncGitHub, universalSync } from "./sync-adapters";
beforeEach(() => vi.resetAllMocks());
it("rejects unsupported providers instead of returning successful empty data", async () => {
  await expect(universalSync("unregistered", {})).rejects.toThrow("Unsupported sync provider");
});
it("preserves a genuinely empty successful account", async () => {
  github.listRepos.mockResolvedValue([]);
  await expect(syncGitHub({ accessToken: "fixture" }, { phase: "creamy" })).resolves.toEqual({
    entities: [],
    coverage: "bounded",
  });
});
it.each([401, 429, 503])("does not turn HTTP%s into a successful empty extract", async (status) => {
  github.listRepos.mockRejectedValue(new Error(`HTTP ${status}`));
  await expect(syncGitHub({ accessToken: "fixture" }, { phase: "creamy" })).rejects.toThrow(
    `HTTP ${status}`
  );
});
it("discovers repositories for task-only extraction without emitting unrequested repository rows", async () => {
  github.listRepos.mockResolvedValue([{ id: 1, full_name: "team/repo" }]);
  github.listIssues.mockResolvedValue([{ id: 2, title: "Fix", state: "open" }]);
  const result = await syncGitHub(
    { accessToken: "fixture" },
    { entityType: "task", phase: "creamy" }
  );
  expect(github.listIssues).toHaveBeenCalledWith("team", "repo", expect.anything());
  expect(result.entities.map((e) => e.entity_type)).toEqual(["task"]);
});
it("does not silently drop a failed repository when another repository succeeds", async () => {
  github.listRepos.mockResolvedValue([
    { id: 1, full_name: "team/one" },
    { id: 2, full_name: "team/two" },
  ]);
  github.listIssues
    .mockResolvedValueOnce([{ id: 3, title: "Fix" }])
    .mockRejectedValueOnce(new Error("rate limited"));
  await expect(syncGitHub({ accessToken: "fixture" }, { entityType: "task" })).rejects.toThrow(
    "rate limited"
  );
});
it("rejects unsupported objects and unavailable source access", async () => {
  await expect(syncGitHub({}, { entityType: "project" })).rejects.toThrow(
    "Unsupported GitHub entity type"
  );
  await expect(syncGitHub({}, { entityType: "task" })).rejects.toThrow("access unavailable");
});
