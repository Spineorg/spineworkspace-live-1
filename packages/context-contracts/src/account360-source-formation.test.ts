import { describe, expect, it } from "vitest";

import {
  ACCOUNT_360_REQUIRED_SOURCE_FAMILIES,
  assessAccount360SourceFormation,
} from "./account360-source-formation.js";

describe("Account 360 source formation", () => {
  it("is not formed when nothing is connected", () => {
    const formation = assessAccount360SourceFormation([]);
    expect(formation.formed).toBe(false);
    expect(formation.state).toBe("not_formed");
    expect(formation.missing).toEqual([...ACCOUNT_360_REQUIRED_SOURCE_FAMILIES]);
  });

  it("is not formed from one connector — CRM alone is not a 360", () => {
    const formation = assessAccount360SourceFormation(["crm"]);
    expect(formation.formed).toBe(false);
    expect(formation.state).toBe("forming");
    expect(formation.connected).toEqual(["crm"]);
    expect(formation.missing).toEqual(["billing", "support", "mail", "collaboration"]);
    expect(formation.reason).toMatch(/customer context alone/i);
  });

  it("is forming when some but not all required families are connected", () => {
    const formation = assessAccount360SourceFormation(["crm", "billing"]);
    expect(formation.formed).toBe(false);
    expect(formation.state).toBe("forming");
    expect(formation.missing).toEqual(["support", "mail", "collaboration"]);
  });

  it("is formed only when CRM, billing, support, mail, and collaboration are connected", () => {
    const formation = assessAccount360SourceFormation([
      "crm",
      "billing",
      "support",
      "mail",
      "collaboration",
    ]);
    expect(formation.formed).toBe(true);
    expect(formation.state).toBe("formed");
    expect(formation.missing).toEqual([]);
  });
});
