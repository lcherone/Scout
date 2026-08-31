import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { AddressInfo } from "node:net";
import { afterEach, describe, expect, it } from "vitest";
import { createScout, type ScoutServices } from "../../src/app.js";
import { createWebApp, formatBritishDate, formatJiraDescription, renderMarkdown } from "../../src/web.js";

let services: ScoutServices | undefined;
let root: string | undefined;

afterEach(async () => {
  services?.close();
  services = undefined;
  if (root) await rm(root, { recursive: true, force: true });
  root = undefined;
});

describe("web boundary", () => {
  it("formats stored timestamps as readable British dates", () => {
    expect(formatBritishDate("2026-08-25T01:09:31.271+0100")).toBe("25 August 2026 at 01:09");
    expect(formatBritishDate("not-a-date")).toBe("not-a-date");
  });

  it("turns newline-preserved Jira descriptions into readable Markdown structure", () => {
    const source = "Requester: Megan Hetherington\nRequest source (eg. email, Jira directly, Slack): Email\nDescription:\nThe following are mandatory fields\nAddress Line 1\nTown\nPostcode/zip code\nInternational dialling code\nif the address for line 1 is over 35 characters is it possible to move the rest to line 2?\nScreenshot/Mockup:";
    const markdown = formatJiraDescription(source);
    const html = renderMarkdown(markdown);
    expect(markdown).toContain("**Requester:** Megan Hetherington");
    expect(markdown).toContain("### Description");
    expect(markdown).toContain("- Address Line 1\n- Town\n- Postcode/zip code\n- International dialling code");
    expect(markdown).toContain("### Screenshot/Mockup");
    expect(html).toContain("<strong>Requester:</strong>");
    expect(html).toContain("<h3>Description</h3>");
    expect(html).toContain("<ul>");
  });

  it("renders known-fact Markdown while removing unsafe HTML", () => {
    const html = renderMarkdown('# Change Summary\n\n[Jira](https://jira.example.test/SS-184)\n\n- [x] Home page loads\n\n`hero--mobile`\n\n<img src="https://example.test/after.png" width="500" onerror="alert(1)">\n\n<script>alert(2)</script>\n\n[unsafe](javascript:alert(3))');

    expect(html).toContain("<h1>Change Summary</h1>");
    expect(html).toContain('href="https://jira.example.test/SS-184"');
    expect(html).toContain('target="_blank"');
    expect(html).toContain('type="checkbox"');
    expect(html).toContain("checked");
    expect(html).toContain("<code>hero--mobile</code>");
    expect(html).toContain('src="https://example.test/after.png"');
    expect(html).not.toContain("onerror");
    expect(html).not.toContain("<script");
    expect(html).not.toContain("javascript:");
  });

  it("renders statuses but never environment secrets", async () => {
    root = await mkdtemp(join(tmpdir(), "scout-web-"));
    services = createScout({
      dataRoot: root,
      loadEnvFile: false,
      env: {
        JIRA_BASE_URL: "https://jira.example.test",
        JIRA_EMAIL: "dev@example.test",
        JIRA_API_TOKEN: "jira-secret-not-for-html",
        GITHUB_TOKEN: "github-secret-not-for-html",
      },
    });
    const server = createWebApp(services).listen(0, "127.0.0.1");
    await new Promise<void>((resolve) => server.once("listening", resolve));
    const { port } = server.address() as AddressInfo;
    const routes = ["/", "/knowledge", "/intents", "/tools", "/rules", "/mcp", "/history", "/settings"];
    const pages = await Promise.all(routes.map(async (route) => [route, await fetch(`http://127.0.0.1:${port}${route}`).then((response) => response.text())] as const));
    const html = pages.find(([route]) => route === "/")![1];
    const mcpHtml = pages.find(([route]) => route === "/mcp")![1];
    await new Promise<void>((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));

    expect(html).toContain("What would you like to do?");
    expect(html).toContain("Jira");
    expect(html).toContain("GitHub");
    expect(html).toContain("OpenAI");
    expect(html).toContain("MCP");
    expect(html).not.toContain("Github");
    expect(html).not.toContain("Openai");
    expect(html).not.toContain("jira-secret-not-for-html");
    expect(html).not.toContain("github-secret-not-for-html");
    for (const [route, page] of pages) {
      expect(page.match(/class="landing-footer"/g), route).toHaveLength(1);
      expect(page, route).toContain("Integration status");
      expect(page, route).toContain("Settings");
      expect(page, route).not.toContain("jira-secret-not-for-html");
      expect(page, route).not.toContain("github-secret-not-for-html");
    }
    expect(mcpHtml).toContain("Codex context lifecycle");
    expect(mcpHtml).toContain("[mcp_servers.scout]");
  });

  it("renders the homepage before slow integration checks finish and reuses their cached result", async () => {
    root = await mkdtemp(join(tmpdir(), "scout-web-status-cache-"));
    services = createScout({ dataRoot: root, loadEnvFile: false });
    let healthCalls = 0;
    let releaseHealth!: () => void;
    const healthGate = new Promise<void>((resolve) => { releaseHealth = resolve; });
    const slowHealth = async () => {
      healthCalls += 1;
      await healthGate;
      return { available: true };
    };
    services.jira.health = slowHealth;
    services.github.health = slowHealth;
    const server = createWebApp(services).listen(0, "127.0.0.1");
    await new Promise<void>((resolve) => server.once("listening", resolve));
    const { port } = server.address() as AddressInfo;
    const origin = `http://127.0.0.1:${port}`;

    try {
      const homepage = await Promise.race([
        fetch(`${origin}/`),
        new Promise<never>((_resolve, reject) => setTimeout(() => reject(new Error("Homepage waited for integration health.")), 250)),
      ]);
      expect(await homepage.text()).toContain("What would you like to do?");
      expect(healthCalls).toBe(2);

      releaseHealth();
      await expect(fetch(`${origin}/status/integrations`).then((response) => response.json())).resolves.toMatchObject({ jira: true, github: true });
      await fetch(`${origin}/`);
      expect(healthCalls).toBe(2);
    } finally {
      releaseHealth();
      await new Promise<void>((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
    }
  });

  it("renders drill-down History and app-owned Settings with local export", async () => {
    root = await mkdtemp(join(tmpdir(), "scout-web-phase7-"));
    services = createScout({ dataRoot: root, loadEnvFile: false, env: {} });
    const result = await services.query.run("Show details about DEMO-1042");
    await services.query.run("Create a branch name", result.sessionId, result.interactionId);
    const server = createWebApp(services).listen(0, "127.0.0.1");
    await new Promise<void>((resolve) => server.once("listening", resolve));
    const { port } = server.address() as AddressInfo;
    const origin = `http://127.0.0.1:${port}`;
    const history = await fetch(`${origin}/history`).then((response) => response.text());
    const detail = await fetch(`${origin}/history/${result.sessionId}`).then((response) => response.text());
    const settings = await fetch(`${origin}/settings`).then((response) => response.text());
    const exported = await fetch(`${origin}/settings/export`).then((response) => response.json()) as { version: number; data: { interactions: unknown[] } };
    const backup = new Uint8Array(await fetch(`${origin}/settings/backup`).then((response) => response.arrayBuffer()));
    await new Promise<void>((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));

    expect(history).toContain("Show details about DEMO-1042");
    expect(history).not.toContain("DEMO-1042-atlas-cache-catalog-lookups");
    expect(detail).toContain("Create a branch name");
    expect(settings).toContain("Content and freshness");
    expect(settings).toContain("Data and backup");
    expect(settings).not.toContain("API_TOKEN");
    expect(exported.version).toBe(1);
    expect(exported.data.interactions).toHaveLength(2);
    expect(new TextDecoder().decode(backup.slice(0, 16))).toBe("SQLite format 3\0");
  });
});
