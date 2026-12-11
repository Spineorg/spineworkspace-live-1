import { describe, expect, it } from "vitest";

import { readBuildMarker } from "./build-marker";

const commit = "0123456789abcdef0123456789abcdef01234567";

describe("readBuildMarker", () => {
  it("reports the commit, branch, build and runner a marked deploy set", () => {
    expect(
      readBuildMarker({
        BUILD_COMMIT: commit,
        BUILD_BRANCH: "main",
        BUILD_ID: "3f1c2b9e-0000-4000-8000-000000000000",
        BUILD_RUNNER: "workers-builds",
        CF_VERSION_METADATA: { id: "5e0a5b1c-0000-4000-8000-000000000000", tag: commit.slice(0, 12) },
      }),
    ).toEqual({
      commit,
      branch: "main",
      buildId: "3f1c2b9e-0000-4000-8000-000000000000",
      runner: "workers-builds",
      versionId: "5e0a5b1c-0000-4000-8000-000000000000",
      versionTag: commit.slice(0, 12),
      marked: true,
    });
  });

  it("reports an unmarked Worker as unmarked, never with a guessed commit", () => {
    expect(readBuildMarker({})).toEqual({
      commit: null,
      branch: null,
      buildId: null,
      runner: null,
      versionId: null,
      versionTag: null,
      marked: false,
    });
    expect(readBuildMarker(undefined).marked).toBe(false);
  });

  it("rejects a malformed commit, an unknown runner and control characters", () => {
    const marker = readBuildMarker({
      BUILD_COMMIT: commit.slice(0, 12),
      BUILD_RUNNER: "vercel",
      BUILD_BRANCH: "main\nX-Injected: 1",
    });
    expect(marker.commit).toBeNull();
    expect(marker.runner).toBeNull();
    expect(marker.branch).toBeNull();
    expect(marker.marked).toBe(false);
  });
});
