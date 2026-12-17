// @vitest-environment jsdom

import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it } from "vitest";
import AgenticHomePage from "./page";
import { workbenchHref } from "@/lib/app-origins";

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

it("renders Twin Home without specimen data and sends Twin to the Workbench", async () => {
  await act(async () => {
    root.render(<AgenticHomePage />);
  });
  const text = container.textContent ?? "";
  expect(container.querySelectorAll("h1")).toHaveLength(1);
  expect(container.querySelector("h1")?.textContent).toBe("Twin Home");
  expect(text).toContain("Not open yet");
  expect(text).toContain("Observe");
  expect(text).toContain("Memory");
  expect(text).not.toMatch(/connected|live|ready|online|Northwind|Priya|Contoso/i);
  const twin = container.querySelector(`a[href="${workbenchHref("/workspace/twin")}"]`);
  expect(twin?.textContent).toBe("Open Twin in the Workbench");
  expect(workbenchHref("/workspace/twin")).toMatch(/^https:\/\/app\.[^/]+\/workspace\/twin$/);
  expect(container.querySelector("form, input, button[type='submit']")).toBeNull();
});
