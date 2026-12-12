/**
 * Build and deployment markers (ADR-2026-11-26-02, decision 6).
 *
 * Every Worker deploy, backend or frontend, carries the commit it was built from. The deploy wrapper
 * (`scripts/release/deploy-marker.mjs`) sets:
 * - the Cloudflare version tag: the 12-character commit;
 * - the version message: `<commit> <runner>/<build id>`;
 * - four build variables: BUILD_COMMIT, BUILD_BRANCH, BUILD_ID, BUILD_RUNNER.
 *
 * A Worker reports them from `/health` with `readBuildMarker(env)`. When the version metadata binding is
 * configured (`version_metadata = { binding = "CF_VERSION_METADATA" }`), its version ID and tag are included.
 * Anything missing or malformed reads as null; an unmarked Worker reports `marked: false`, never a guess.
 */

export const BUILD_RUNNERS = [
  "workers-builds",
  "circleci",
  "github-actions",
  "bitbucket-pipelines",
  "local",
] as const;

export type BuildRunner = (typeof BUILD_RUNNERS)[number];

export interface BuildMarker {
  /** Full 40-character commit, or null when the Worker was deployed without a marker. */
  commit: string | null;
  branch: string | null;
  buildId: string | null;
  runner: BuildRunner | null;
  /** Cloudflare Worker version ID and tag, from the version metadata binding. */
  versionId: string | null;
  versionTag: string | null;
  /** True only when a valid commit is present. */
  marked: boolean;
}

export interface BuildMarkerEnv {
  BUILD_COMMIT?: unknown;
  BUILD_BRANCH?: unknown;
  BUILD_ID?: unknown;
  BUILD_RUNNER?: unknown;
  CF_VERSION_METADATA?: { id?: unknown; tag?: unknown } | null;
}

const COMMIT = /^[0-9a-f]{40}$/;
const MAX_TEXT = 128;

function hasControlCharacter(value: string): boolean {
  for (const char of value) if ((char.codePointAt(0) ?? 0) < 0x20) return true;
  return false;
}

function text(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  return trimmed && trimmed.length <= MAX_TEXT && !hasControlCharacter(trimmed) ? trimmed : null;
}

export function readBuildMarker(env: BuildMarkerEnv | null | undefined): BuildMarker {
  const commitText = text(env?.BUILD_COMMIT);
  const commit = commitText && COMMIT.test(commitText) ? commitText : null;
  const runnerText = text(env?.BUILD_RUNNER);
  const runner = runnerText && (BUILD_RUNNERS as readonly string[]).includes(runnerText) ? (runnerText as BuildRunner) : null;
  return {
    commit,
    branch: text(env?.BUILD_BRANCH),
    buildId: text(env?.BUILD_ID),
    runner,
    versionId: text(env?.CF_VERSION_METADATA?.id),
    versionTag: text(env?.CF_VERSION_METADATA?.tag),
    marked: commit !== null,
  };
}
