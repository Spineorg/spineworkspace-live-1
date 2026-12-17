import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import { AppShell, SHELL_APPLICATIONS, type AppShellProps, type ShellContext } from "./index";

const context: ShellContext = {
  organization: { id: "org-1", name: "Organization One" },
  workspace: { id: "ws-1", name: "Workspace One" },
  domain: null,
  account: null,
  role: "Admin",
  user: { name: "Person One", initials: "PO" },
};

function render(overrides: Partial<AppShellProps> = {}): string {
  return renderToStaticMarkup(
    <AppShell
      application="spine-fabric"
      applicationHrefs={{ "human-workbench": "https://app.example/workspace", "agentic-home": null, "spine-fabric": "/", "platform-console": "https://platform.example/" }}
      context={context}
      {...overrides}
    >
      <h1>Page</h1>
    </AppShell>
  );
}

describe("AppShell", () => {
  it("lists the four customer applications in order and marks the current one", () => {
    const html = render();
    const labels = [...html.matchAll(/<li><(?:a|span)[^>]*>([^<]+)<\/(?:a|span)><\/li>/g)].map((m) => m[1]);
    expect(labels.slice(0, 4)).toEqual(SHELL_APPLICATIONS.map((a) => a.label));
    expect(html).toContain('href="/" aria-current="page"');
    expect(html).toMatch(/<span aria-disabled="true" title="Agentic Home is not available yet"/);
    expect(html).toContain('href="https://platform.example/"');
  });

  it("applies the Spine Workspace appearance and uses tokens, never hex colours", () => {
    const html = render({ navigation: [{ label: "Fabric", items: [{ href: "/", label: "Overview", current: true }] }] });
    expect(html).toContain('data-iw-appearance="workspace"');
    expect(html).not.toMatch(/#[0-9a-fA-F]{3,8}\b/);
  });

  it("shows the verified context, with honest placeholders for what is not selected", () => {
    const html = render();
    expect(html).toContain("Organization</span> Organization One");
    expect(html).toContain("Workspace</span> Workspace One");
    expect(html).toContain("Domain</span> Not selected");
    expect(html).toContain("Role</span> Admin");
    expect(html).toContain("An account appears when one is open");
    expect(html).toContain('aria-label="Person One"');
  });

  it("shows the signed-out state and reads nothing without a verified session", () => {
    const html = render({ context: null, signInHref: "https://app.example/login", searchAction: "/search", approvals: { href: "/approvals", count: 3 } });
    expect(html).toContain("Not signed in. Sign in through One Auth");
    expect(html).toContain('href="https://app.example/login"');
    expect(html).not.toContain("Organization One");
    expect(html).not.toContain('role="search"');
    expect(html).not.toContain("Approvals");
    expect(html).toContain("Standby");
    expect(html).toContain("No verified session");
  });

  it("gives counts an accessible name and omits a count it does not know", () => {
    const withCount = render({ approvals: { href: "/approvals", count: 2 } });
    expect(withCount).toContain('aria-label="Approvals, 2 pending"');
    const without = render({ approvals: { href: "/approvals" } });
    expect(without).toContain('aria-label="Approvals"');
    expect(without).not.toMatch(/Approvals<span aria-hidden="true"/);
  });

  it("renders the ink sidebar of the Workbench and Agentic Home designs and the light Console sidebar", () => {
    const navigation = [{ label: "Work", items: [{ href: "/a", label: "A", current: true }, { href: "/b", label: "B" }] }];
    const ink = render({ navigation, sidebarTone: "ink" });
    expect(ink).toContain("bg-shell text-shell-foreground");
    expect(ink).toContain('aria-label="Spine Fabric navigation"');
    expect(ink).toMatch(/href="\/a" aria-current="page" class="[^"]*bg-white\/10/);
    const light = render({ navigation, sidebarTone: "light" });
    expect(light).toContain("border-r border-border bg-card");
    expect(light).toMatch(/href="\/a" aria-current="page" class="[^"]*bg-accent/);
  });

  it("offers a skip link, a labelled search box and the Workbench mode switch", () => {
    const html = render({ searchAction: "/search", mode: { current: "canvas", applicationHref: "/app", canvasHref: "/canvas" } });
    expect(html).toContain('href="#shell-main"');
    expect(html).toContain('id="shell-main"');
    expect(html).toContain('<label for="shell-search" class="sr-only">Search</label>');
    expect(html).toMatch(/href="\/canvas" aria-current="page"/);
  });

  it("shows the Gateway state the host verified", () => {
    const html = render({ status: { gateway: "live", environment: "Production", contractVersion: "1.4.0", notes: ["Data fresh"] } });
    expect(html).toContain("Live Gateway");
    expect(html).toContain("Production");
    expect(html).toContain("Contract 1.4.0");
    expect(html).toContain("Data fresh");
  });
});
