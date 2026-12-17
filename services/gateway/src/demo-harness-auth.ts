/**
 * Demo harness token verification — DECOMMISSIONED.
 *
 * Descope is the sole identity authority for SpineWorkspace (Flow D).
 * Demo and mock authentication paths have been decommissioned across the One Auth boundary.
 * All demo-harness verification calls fail closed unconditionally.
 */

export const DEMO_HARNESS_ISSUER = "demo-dev-only";

export interface DemoHarnessClaims {
  sub: string;
  email: string;
}

export async function verifyDemoHarnessToken(
  _token: string,
  _secret?: string,
  _nowSeconds?: number
): Promise<DemoHarnessClaims | null> {
  // SECURITY (fail-closed, unconditional): Demo harness authentication has been
  // decommissioned. Descope real auth is the sole identity authority.
  return null;
}
