/**
 * Test-only stand-in for the `cloudflare:workers` runtime module.
 *
 * Vitest runs in Node, where the Workers runtime module does not exist.
 * Referenced by services/{gateway,knowledge,workflow} vitest configs via an
 * alias. Provides just enough surface for modules that `extends` these
 * classes to load; it implements no runtime behaviour.
 */

export class WorkerEntrypoint<Env = unknown> {
  protected ctx: unknown;
  protected env: Env;
  constructor(ctx?: unknown, env?: Env) {
    this.ctx = ctx;
    this.env = env as Env;
  }
}

export class DurableObject<Env = unknown> {
  protected ctx: unknown;
  protected env: Env;
  constructor(ctx?: unknown, env?: Env) {
    this.ctx = ctx;
    this.env = env as Env;
  }
}

export class WorkflowEntrypoint<Env = unknown, Params = unknown> {
  protected ctx: unknown;
  protected env: Env;
  constructor(ctx?: unknown, env?: Env) {
    this.ctx = ctx;
    this.env = env as Env;
  }
  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  async run(_event: { payload: Params }, _step: unknown): Promise<unknown> {
    return undefined;
  }
}

export class RpcTarget {}

export const env: Record<string, unknown> = {};

export const tracing = {
  enterSpan: (_name: unknown, fn: (span: { isTraced: boolean; setAttribute: () => void }) => unknown) =>
    fn({ isTraced: false, setAttribute: () => {} }),
};
