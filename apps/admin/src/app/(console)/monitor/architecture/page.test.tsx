/**
 * @vitest-environment jsdom
 */
import { createRoot, type Root } from "react-dom/client";
import { act } from "react";
import { describe, expect, it, beforeEach, afterEach } from "vitest";
import ArchitecturePage from "./page";

describe("Architecture diagram", () => {
  let container: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(async () => {
    await act(async () => {
      root.unmount();
    });
    container.remove();
  });

  it("does not present the old diagram as the current map", async () => {
    await act(async () => {
      root.render(<ArchitecturePage />);
    });
    const html = container.innerHTML;
    expect(container.querySelectorAll("h1")).toHaveLength(1);
    expect(container.querySelector("h1")?.textContent).toBe("Architecture diagram");
    expect(html).toContain("Not a live inventory");
    expect(html).not.toContain("Complete mapping");
    expect(html).not.toContain("TailAdmin");
    expect(html).not.toContain("cdn.jsdelivr.net");
  });
});
