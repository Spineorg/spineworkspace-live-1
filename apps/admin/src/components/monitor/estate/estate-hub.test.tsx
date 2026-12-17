// @vitest-environment jsdom

import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it } from "vitest";
import { EstateHub } from "./estate-hub";
import { platformHref } from "@/lib/app-origins";

let container: HTMLDivElement;
let root: Root;

beforeEach(() => {
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
});

it("lists recorded surfaces without presenting analytics or incidents as live", async () => {
  await act(async () => {
    root.render(<EstateHub />);
  });
  const text = container.textContent ?? "";
  expect(text).toContain("Planning notes · not a live read");
  expect(text).toContain("Not read");
  expect(text).toContain("SpineWorkspace");
  expect(text).toContain("Showing 30 of 30 surfaces");
  expect(container.querySelectorAll("h1")).toHaveLength(1);
  expect(text).toContain("recorded note");
  expect(text).not.toContain(" · Ready");
  expect(text).not.toContain("Vercel Ready");
  expect(text).not.toContain("Live snapshot");
  expect(text).not.toContain("21,231");
  expect(text).not.toContain("visits 24h");
  expect(text).not.toContain("Vercel API");
  expect(text).not.toContain("5,286");
  expect(container.querySelector('a[href^="/control"]')).toBeNull();
  expect(text).toContain("operator Admin console");
  const platform = container.querySelector(`a[href="${platformHref("/")}"]`);
  expect(platform?.textContent).toBe("Platform Console");
  expect(platformHref("/")).toMatch(/^https:\/\/platform\.[^/]+\/$/);
  expect(text).not.toContain("Add to sidebar");
  expect(container.innerHTML).not.toContain("bg-[#f38020]");
  expect(container.innerHTML).not.toContain("bg-[#ff3b30]");
  expect(container.innerHTML).not.toContain("#ffca28");
  expect(container.innerHTML).toContain("shadow-sm");
  const stats = [...container.querySelectorAll("div")].find(
    (node) => node.className.includes("rounded-lg") && node.textContent?.includes("Total surfaces"),
  );
  expect(stats?.parentElement?.parentElement?.className).toContain("py-4");
  expect(stats?.parentElement?.parentElement?.className).not.toContain("py-5");
  expect(container.innerHTML).not.toContain("tracking-widest");
  expect(container.innerHTML).not.toContain("max-w-[1440px]");
  expect(container.innerHTML).not.toContain("bg-zinc-900");
  expect(container.innerHTML).not.toContain("bg-white");
  const selectedCount = [...container.querySelectorAll("button span")].find((node) =>
    node.parentElement?.className.includes("bg-foreground"),
  );
  expect(selectedCount?.className).toContain("text-background");
  expect(selectedCount?.className).not.toContain("text-white");
  expect(container.querySelector("select")?.className).toContain("border-border");
  const recordedCount = [...container.querySelectorAll("span")].find((node) => node.textContent === "30");
  expect(recordedCount?.className).toContain("font-mono");
  expect(recordedCount?.className).toContain("text-lg");
  expect(recordedCount?.className).not.toContain("text-2xl");
  expect(container.innerHTML).not.toContain("text-[10px]");
  const footer = [...container.querySelectorAll("div")].find((node) =>
    node.textContent?.startsWith("Static planning notes dated"),
  );
  expect(footer?.className).toContain("text-sm");
  expect(footer?.className).toContain("leading-6");
  expect(footer?.className).not.toContain("text-[11px]");
  const playbook = [...container.querySelectorAll("h2, h3")].find((node) => node.textContent === "How to use them");
  expect(playbook?.className).toContain("text-sm");
  expect(playbook?.className).toContain("leading-6");
  expect(playbook?.className).not.toContain("text-[11px]");
  expect(playbook?.className).not.toContain("uppercase");
  const tier = [...container.querySelectorAll("div")].find((node) => node.textContent === "Tier 1 — Production");
  expect(tier?.className).toContain("text-sm");
  expect(tier?.className).toContain("leading-6");
  expect(tier?.className).not.toContain("text-[11px]");
  expect(tier?.parentElement?.className).toContain("p-4");
  expect(tier?.parentElement?.className).not.toMatch(/(?:^|\s)p-3(?:\s|$)/);
  const staticNote = [...container.querySelectorAll("div")].find(
    (node) => node.textContent === "This page is a static list.",
  );
  expect(staticNote?.parentElement?.className).toContain("p-4");
  expect(staticNote?.parentElement?.className).not.toMatch(/(?:^|\s)p-3(?:\s|$)/);
  const traffic = [...container.querySelectorAll("div")].find(
    (node) => node.textContent === "Recorded product app address. Traffic is not measured here.",
  );
  expect(traffic?.className).toContain("p-4");
  expect(traffic?.className).not.toMatch(/(?:^|\s)px-3(?:\s|$)/);
  const here = [...container.querySelectorAll("div")].find((node) =>
    node.textContent?.startsWith("★ You are here"),
  );
  expect(here?.className).toContain("p-4");
  const surfaces = [...container.querySelectorAll("div")].find((node) => node.textContent === "Total surfaces");
  expect(surfaces?.className).toContain("text-[11px]");
  expect(surfaces?.className).toContain("uppercase");
  const codePaths = [...container.querySelectorAll("div")].find((node) =>
    node.textContent?.includes("packages/workbenches/src/*") && node.className.includes("font-mono"),
  );
  expect(codePaths?.className).toContain("text-sm");
  expect(codePaths?.className).not.toContain("text-[11px]");
});
