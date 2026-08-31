import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { createScout } from "../../src/app.js";

describe("intent configuration", () => {
  it("creates, reads, updates, disables and removes schema-backed intents", async () => {
    const root = await mkdtemp(join(tmpdir(), "scout-intents-"));
    const scout = createScout({ dataRoot: root, loadEnvFile: false, env: {} });
    const draft = { id: "release_notes", name: "Release notes", description: "Compile release notes for a request.", enabled: true, matcher: { phrases: ["write release notes"], symbols: [] }, requirements: ["memory.search"], output: { type: "template" as const, template: "Release notes\n{{request}}" }, examples: ["Write release notes for today"] };
    expect(scout.intents.validate(draft).success).toBe(true);
    scout.intents.save(draft);
    expect(scout.intents.get("release_notes")).toMatchObject({ source: "manual", enabled: true });
    const result = await scout.query.run("Write release notes for today");
    expect(result.plan.map(({ id }) => id)).toEqual(["release_notes"]);
    expect(result.output).toContain("Release notes\nWrite release notes for today");
    expect(scout.intents.get("release_notes")?.usage.runCount).toBe(1);
    scout.intents.setEnabled("release_notes", false);
    expect((await scout.query.run("Write release notes for today")).plan.map(({ id }) => id)).toEqual(["general_query"]);
    scout.intents.remove("release_notes");
    expect(scout.intents.get("release_notes")).toBeUndefined();
    scout.close(); await rm(root, { recursive: true, force: true });
  });

  it("rejects invalid definitions without changing the human-readable file and supports built-in overrides", async () => {
    const root = await mkdtemp(join(tmpdir(), "scout-intents-"));
    const scout = createScout({ dataRoot: root, loadEnvFile: false, env: {} });
    const before = await readFile(scout.intents.filename, "utf8");
    expect(scout.intents.validate({ id: "BAD ID" }).success).toBe(false);
    expect(() => scout.intents.save({ id: "BAD ID" })).toThrow();
    expect(await readFile(scout.intents.filename, "utf8")).toBe(before);
    scout.intents.setEnabled("branch_name", false);
    expect(scout.intents.get("branch_name")).toMatchObject({ source: "built-in", overridden: true, enabled: false });
    expect((await scout.query.run("Create a branch name for DEMO-1042")).plan.map(({ id }) => id)).not.toContain("branch_name");
    scout.intents.remove("branch_name");
    expect(scout.intents.get("branch_name")).toMatchObject({ overridden: false, enabled: true });
    scout.close(); await rm(root, { recursive: true, force: true });
  });

  it("mock-tests and combines a configured intent with a built-in intent", async () => {
    const root = await mkdtemp(join(tmpdir(), "scout-intents-"));
    const scout = createScout({ dataRoot: root, loadEnvFile: false, env: {} });
    const custom = { id: "handover", name: "Handover", description: "Compile a handover beside ticket work.", enabled: true, matcher: { phrases: ["write a handover"], symbols: ["jira_ticket" as const] }, requirements: ["jira.issue"], output: { type: "template" as const, template: "Handover for {{request}}" }, examples: ["Write a handover for DEMO-1042"] };
    expect(scout.intents.test(custom, custom.examples[0], [{ type: "jira_ticket", key: "DEMO-1042", matchedBy: "test" }])).toMatchObject({ matched: true });
    scout.intents.save(custom);
    const result = await scout.query.run("Show details for DEMO-1042 and write a handover");
    expect(result.plan.map(({ id }) => id)).toEqual(["ticket_details", "handover"]);
    expect(result.output).toContain("Ticket details");
    expect(result.output).toContain("Handover for");
    scout.close(); await rm(root, { recursive: true, force: true });
  });
});
