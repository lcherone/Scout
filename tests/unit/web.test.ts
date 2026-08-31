import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { AddressInfo } from "node:net";
import { afterEach, describe, expect, it } from "vitest";
import { createScout, type ScoutServices } from "../../src/app.js";
import { createWebApp } from "../../src/web.js";

let services: ScoutServices | undefined;
let root: string | undefined;

afterEach(async () => {
  services?.close();
  services = undefined;
  if (root) await rm(root, { recursive: true, force: true });
  root = undefined;
});

describe("web boundary", () => {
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
    const html = await fetch(`http://127.0.0.1:${port}/`).then((response) => response.text());
    const mcpHtml = await fetch(`http://127.0.0.1:${port}/mcp`).then((response) => response.text());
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
    expect(mcpHtml).toContain("Codex context lifecycle");
    expect(mcpHtml).toContain("[mcp_servers.scout]");
    expect(mcpHtml).not.toContain("jira-secret-not-for-html");
    expect(mcpHtml).not.toContain("github-secret-not-for-html");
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
