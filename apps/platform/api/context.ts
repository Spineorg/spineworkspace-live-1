import type { FetchCreateContextFnOptions } from "@trpc/server/adapters/fetch";
import type { CurrentMembershipResolver } from "./services/current-authority";

export type TrpcContext = {
  req: Request;
  resHeaders: Headers;
  membership?: CurrentMembershipResolver;
};

export async function createContext(
  opts: FetchCreateContextFnOptions,
  membership?: CurrentMembershipResolver,
): Promise<TrpcContext> {
  return { req: opts.req, resHeaders: opts.resHeaders, membership };
}
