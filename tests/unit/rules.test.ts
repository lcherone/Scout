import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { createScout } from "../../src/app.js";

describe("rule configuration and compilation", () => {
  it("persists readable Markdown and matches global, intent and project scopes in priority order", async () => {
    const root = await mkdtemp(join(tmpdir(), "scout-rules-"));
    const scout = createScout({ dataRoot: root, loadEnvFile: false, env: {} });
    scout.rules.save({ id: "global-safe", name: "Global safety", enabled: true, priority: 5, scope: "global", targets: [], body: "Never expose credentials." });
    scout.rules.save({ id: "ticket-focus", name: "Ticket focus", enabled: true, priority: 20, scope: "intent", targets: ["ticket_details"], body: "Keep ticket summaries concise." });
    scout.rules.save({ id: "other-project", name: "Other project", enabled: true, priority: 90, scope: "project", targets: ["other"], body: "This must not appear." });
    scout.rules.save({ id: "disabled", name: "Disabled", enabled: false, priority: 100, scope: "global", targets: [], body: "Disabled text." });
    const markdown = await readFile(join(root, "rules", "global", "global-safe.md"), "utf8");
    expect(markdown).toContain("scope: global\n");
    expect(markdown).toContain("Never expose credentials.");
    const result = await scout.query.run("Show details about DEMO-1042");
    expect(result.rules.map(({ id }) => id)).toEqual(["ticket-focus", "global-safe"]);
    expect(result.output.indexOf("Ticket focus")).toBeLessThan(result.output.indexOf("Global safety"));
    expect(result.output).not.toContain("This must not appear");
    expect(result.output).not.toContain("Disabled text");
    expect(scout.rules.get("ticket-focus")?.usage.runCount).toBe(1);
    scout.close(); await rm(root, { recursive: true, force: true });
  });

  it("previews matching and supports enable, update and delete", async () => {
    const root = await mkdtemp(join(tmpdir(), "scout-rules-"));
    const scout = createScout({ dataRoot: root, loadEnvFile: false, env: {} });
    const rule = { id: "repo-rule", name: "Repository rule", enabled: true, priority: 3, scope: "repository" as const, targets: ["example-org/sample-storefront"], body: "Review changed files." };
    expect(scout.rules.preview(rule, { intents: [], projects: [], repositories: ["example-org/sample-storefront"], people: [], tools: [] })).toMatchObject({ matched: true });
    expect(scout.rules.preview(rule, { intents: [], projects: [], repositories: ["elsewhere/repo"], people: [], tools: [] })).toMatchObject({ matched: false });
    scout.rules.save(rule);
    scout.rules.setEnabled(rule.id, false);
    expect(scout.rules.get(rule.id)?.enabled).toBe(false);
    scout.rules.remove(rule.id);
    expect(scout.rules.get(rule.id)).toBeUndefined();
    scout.close(); await rm(root, { recursive: true, force: true });
  });
});
