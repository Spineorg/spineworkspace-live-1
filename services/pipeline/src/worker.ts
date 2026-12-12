import { WorkerEntrypoint } from "cloudflare:workers";
import { handleMemoryReview, type MemoryReviewEnv } from "./memory-review";

// Keep queue, scheduled and public HTTP behavior on the existing Pipeline.
export { default } from "./index";

/**
 * Private binding used by the authenticated Web BFF and Gateway HTTP adapter.
 * Both resolve membership and inject tenant/reviewer; browsers cannot select this class.
 * Service bindings do not need or manufacture a public trust header.
 */
export class MemoryReviewService extends WorkerEntrypoint<MemoryReviewEnv> {
  fetch(request: Request): Promise<Response> {
    return handleMemoryReview(request, this.env);
  }
}
