import { describe, expect, it, vi } from "vitest";

vi.mock("next/navigation", () => ({
  redirect: (url: string) => {
    throw new Error(`REDIRECT:${url}`);
  },
}));

import TailAdminArchitecturePage from "./page";

describe("/monitor/tailadmin-architecture", () => {
  it("opens the architecture note", () => {
    expect(() => TailAdminArchitecturePage()).toThrow("REDIRECT:/monitor/architecture");
  });
});
