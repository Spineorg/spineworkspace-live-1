import { isPipelineRunId, parsePipelineConsoleEvidence } from "../../../packages/contracts/src/pipeline-console";
import { pipelineReadback, type PipelineReadbackDeps, type PipelineReadbackScope } from "./data-quality";

/** Read-only slice of the base Gateway console; workflow changes use their owning authority. */
export function handlePipelineConsoleGateway(
  request: Request,
  scope: PipelineReadbackScope,
  deps: PipelineReadbackDeps,
): Promise<Response> {
  const prefix = "/api/v1/pipeline-console";
  const path = new URL(request.url).pathname;
  const suffix = path.slice(prefix.length);
  const runId = suffix.startsWith("/runs/") ? suffix.slice("/runs/".length) : null;
  if (!path.startsWith(prefix) || (!["", "/runs", "/workflow"].includes(suffix) && !isPipelineRunId(runId))) {
    return Promise.resolve(Response.json({ error: "route_not_found" }, { status: 404, headers: { "Cache-Control": "private, no-store" } }));
  }
  return pipelineReadback(request, scope, deps, {
    path: `/internal/console/pipelines${suffix}`,
    unavailable: "pipeline_console_unavailable",
    invalid: "pipeline_console_invalid_response",
    parse(value, expected) {
      const evidence = parsePipelineConsoleEvidence(value, expected);
      if (runId && (evidence?.runs.length !== 1 || evidence.runs[0].id !== runId)) return null;
      return evidence;
    },
  });
}
