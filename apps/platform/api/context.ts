import type { FetchCreateContextFnOptions } from "@trpc/server/adapters/fetch";
import type { CurrentMembershipResolver } from "./services/current-authority";
import type { OnboardingProvisioningContext } from "./services/onboarding-provisioning";

export type TrpcContext = {
  req: Request;
  resHeaders: Headers;
  membership?: CurrentMembershipResolver;
  /** Present only when the Platform database adapter is configured. */
  onboarding?: OnboardingProvisioningContext;
};

export async function createContext(
  opts: FetchCreateContextFnOptions,
  membership?: CurrentMembershipResolver,
  onboarding?: OnboardingProvisioningContext,
): Promise<TrpcContext> {
  return { req: opts.req, resHeaders: opts.resHeaders, membership, onboarding };
}
