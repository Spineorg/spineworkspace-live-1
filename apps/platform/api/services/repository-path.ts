import { existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { resolve } from "node:path";

const candidates = [
  fileURLToPath(new URL("../../../../", import.meta.url)),
  process.cwd(),
  resolve(process.cwd(), "../.."),
];

/** Resolve from source tests and the bundled production entry without assuming CWD. */
export const repositoryRoot = candidates.find(candidate => existsSync(resolve(candidate, "apps/platform/package.json"))) ?? process.cwd();

export function repositoryPath(...segments: string[]) {
  if (segments.some(segment => segment.startsWith("/") || segment.split(/[\\/]/).includes(".."))) {
    throw new Error("repository_path_invalid");
  }
  return resolve(repositoryRoot, ...segments);
}
