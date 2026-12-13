/**
 * Denial cases for the store access decision.
 *
 * These assert the access contract's rules through the Gateway's resolver, so
 * they cannot be written until the contract is on main and
 * resolveStorePrincipal() exists. They are listed as todos so the gap stays
 * visible in test output instead of being forgotten. They are NOT passing
 * tests and prove nothing yet.
 */

import { describe, it } from "vitest";

describe("store access denials (blocked on contract merge)", () => {
  it.todo("denies an external principal writing canonical state");
  it.todo("denies a principal whose grant has expired");
  it.todo("denies a principal whose grant has been revoked");
  it.todo("denies a grant with no expiry or an unparseable expiry");
  it.todo("denies a principal reading or writing another tenant's store");
  it.todo("denies a principal with an empty id or empty tenant");
  it.todo("denies reading human scope owned by another user");
  it.todo("denies an agent reading AI scope bound to a different agent");
  it.todo("denies delete by any non-service principal");
  it.todo("never resolves a host MCP identity as a principal");
  it.todo("resolves the grant from spine_consent_grants, never from token claims");
});
