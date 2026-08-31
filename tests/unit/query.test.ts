import { describe, expect, it } from "vitest";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createScout } from "../../src/app.js";
import type { AssistantProvider, AssistantTask } from "../../src/assistant.js";
import { renderMarkdown } from "../../src/web.js";

class ClassifyingProvider implements AssistantProvider {
  readonly id = "fixture" as const;
  readonly available = true;
  readonly capabilities = { currentInformation: false, external: false } as const;
  async complete(kind: AssistantTask): Promise<string> {
    if (kind === "classification") return JSON.stringify({ intentIds: ["release_check"], rationale: "The unresolved fragment asks for release preparation." });
    if (kind === "general") return "General fixture answer";
    throw new Error(`Unexpected task ${kind}`);
  }
}

describe("fixture query pipeline", () => {
  it("resolves the canonical multi-intent request and persists reusable knowledge", async () => {
    const root = await mkdtemp(join(tmpdir(), "scout-query-"));
    const scout = createScout({ dataRoot: root, loadEnvFile: false });
    const text = "Before I start DEMO-1042, show me the ticket details, create a branch name and use stoker to list atlas-demo.";
    const first = await scout.query.run(text);
    expect(first.plan.map(({ id }) => id)).toEqual(["ticket_details", "start_ticket", "branch_name", "tool_action"]);
    expect(first.output).toContain("DEMO-1042-atlas-cache-catalog-lookups");
    expect(first.output).toContain("atlas-demo-staging-2");
    expect(first.memoryAvailable).toBe(7);
    expect(first.memoryResolved).toBe(7);
    expect(first.memoryUpdates).toBe(7);
    const entityCount = scout.memory.counts().total;
    await scout.query.run(text, first.sessionId);
    expect(scout.memory.counts().total).toBe(entityCount);

    const knowledge = await scout.query.run("What do we know about Atlas Demo Store?");
    expect(knowledge.plan.map(({ id }) => id)).toContain("knowledge_query");
    expect(knowledge.output).toBe("Local knowledge\nFound 1 local knowledge record. Open a result to view its stored details.");
    expect(knowledge.knowledge).toEqual([expect.objectContaining({ title: "Atlas Demo Store", kind: "project" })]);
    expect(knowledge.entities).toEqual([{ kind: "project", name: "Atlas Demo Store", detail: "project:atlas-demo" }]);
    expect(knowledge.output).not.toContain('"symbols"');
    scout.close();
    await rm(root, { recursive: true, force: true });
  });

  it("enriches a code review with linked ticket and people", async () => {
    const root = await mkdtemp(join(tmpdir(), "scout-query-"));
    const scout = createScout({ dataRoot: root, loadEnvFile: false });
    const result = await scout.query.run("Do a full code review of https://github.com/example-org/sample-storefront/pull/42");
    expect(result.plan.map(({ id }) => id)).toEqual(["code_review"]);
    expect(result.output).toContain("Linked ticket\nDEMO-1042 — Cache catalog lookups");
    expect(result.output).toContain("Reviewer One");
    scout.close();
    await rm(root, { recursive: true, force: true });
  });

  it("routes an enabled registered webpage tool without making a fixture network request", async () => {
    const root = await mkdtemp(join(tmpdir(), "scout-query-tool-"));
    const scout = createScout({ dataRoot: root, loadEnvFile: false });
    const result = await scout.query.run("Read webpage https://example.com/docs");
    expect(result.symbols).toContainEqual(expect.objectContaining({ type: "tool", key: "webpage" }));
    expect(result.plan.map(({ id }) => id)).toEqual(["tool_action"]);
    expect(result.output).toContain("webpage result");
    expect(result.output).toContain("Fixture webpage content for https://example.com/docs");
    expect(result.sources).toContainEqual(expect.objectContaining({ provider: "Webpage reader", status: "fixture" }));
    scout.close(); await rm(root, { recursive: true, force: true });
  });

  it("routes the GitHub PR evidence adapter with an exact pull request target", async () => {
    const root = await mkdtemp(join(tmpdir(), "scout-query-github-pr-tool-"));
    const scout = createScout({ dataRoot: root, loadEnvFile: false });
    const result = await scout.query.run("Use PR Evidence to inspect https://github.com/example-org/sample-storefront/pull/42");
    expect(result.symbols).toContainEqual(expect.objectContaining({ type: "tool", key: "github_pr" }));
    expect(result.plan.map(({ id }) => id)).toEqual(["tool_action"]);
    expect(result.output).toContain("github_pr result");
    expect(result.output).toContain("Head: DEMO-1042-atlas-cache-catalog-lookups @ 42abc000fixture");
    expect(result.sources).toContainEqual(expect.objectContaining({ provider: "GitHub PR Evidence", status: "fixture" }));
    expect(scout.memory.findEntityReference("tool:github_pr")).toMatchObject({ title: "GitHub PR Evidence" });
    scout.close(); await rm(root, { recursive: true, force: true });
  });

  it("reuses fresh local ticket evidence for a details-only request", async () => {
    const root = await mkdtemp(join(tmpdir(), "scout-query-freshness-"));
    const scout = createScout({ dataRoot: root, loadEnvFile: false, env: {} });
    await scout.query.run("Show details about DEMO-1042");
    const repeated = await scout.query.run("Show details about DEMO-1042");
    expect(repeated.sources).toContainEqual(expect.objectContaining({ provider: "Jira", status: "cached", message: expect.stringContaining("freshness window") }));
    scout.settings.save({ ...scout.settings.get(), jiraFreshnessMinutes: 0 });
    const forced = await scout.query.run("Show details about DEMO-1042");
    expect(forced.sources).toContainEqual(expect.objectContaining({ provider: "Jira", status: "fixture" }));
    scout.close(); await rm(root, { recursive: true, force: true });
  });

  it("uses the project named in a Stoker request instead of the first configured project", async () => {
    const root = await mkdtemp(join(tmpdir(), "scout-query-stoker-project-"));
    const scout = createScout({ dataRoot: root, loadEnvFile: false });
    scout.projects.save({ id: "example-project-beta", name: "Example Project Beta", aliases: ["example-project-beta"], jiraProjects: ["BETA"], githubRepositories: ["example-org/example-project-beta"], branchAlias: "beta" });
    expect(scout.projects.resolveText("Use stoker to list example-project-beta staging deployments")?.id).toBe("example-project-beta");
    expect(scout.toolRegistry.resolveRequest("stoker", "Use stoker to list example-project-beta staging deployments", scout.projects.resolveText("Use stoker to list example-project-beta staging deployments")!.id)).toEqual({ action: "list", target: "example-project-beta" });
    scout.close(); await rm(root, { recursive: true, force: true });
  });

  it("reconstructs the complete ancestor branch and keeps sibling follow-ups isolated", async () => {
    const root = await mkdtemp(join(tmpdir(), "scout-query-tree-"));
    const scout = createScout({ dataRoot: root, loadEnvFile: false, env: {} });
    const original = await scout.query.run("Show details about DEMO-1042");
    const branchName = await scout.query.run("Create a branch name", original.sessionId, original.interactionId);
    expect(branchName.plan.map(({ id }) => id)).toEqual(["branch_name"]);
    expect(branchName.output).toContain("Conversation branch\n1. Show details about DEMO-1042\n2. Create a branch name (current)");
    expect(branchName.output).toContain("DEMO-1042-atlas-cache-catalog-lookups");
    expect(branchName.conversation.map(({ question }) => question)).toEqual(["Show details about DEMO-1042", "Create a branch name"]);

    const grandchild = await scout.query.run("Suggest the branch name again", branchName.sessionId, branchName.interactionId);
    expect(grandchild.conversation.map(({ question }) => question)).toEqual(["Show details about DEMO-1042", "Create a branch name", "Suggest the branch name again"]);

    const sibling = await scout.query.run("Use stoker to list the project", original.sessionId, original.interactionId);
    expect(sibling.plan.map(({ id }) => id)).toEqual(["tool_action"]);
    expect(sibling.conversation.map(({ question }) => question)).toEqual(["Show details about DEMO-1042", "Use stoker to list the project"]);
    expect(sibling.conversation.map(({ question }) => question)).not.toContain("Create a branch name");

    const other = await scout.query.run("What do we know about Atlas Demo Store?");
    await expect(scout.query.run("Continue", other.sessionId, original.interactionId)).rejects.toThrow("does not belong");
    scout.close();
    await rm(root, { recursive: true, force: true });
  });

  it("preserves deterministic operations and classifies only an unresolved mixed fragment", async () => {
    const root = await mkdtemp(join(tmpdir(), "scout-query-ai-mixed-"));
    const scout = createScout({ dataRoot: root, loadEnvFile: false, env: {}, assistantProvider: new ClassifyingProvider() });
    scout.intents.save({ id: "release_check", name: "Release check", description: "Prepare a release readiness checklist.", enabled: true, matcher: { phrases: ["release readiness ceremony"], symbols: [] }, requirements: ["project"], output: { type: "template", template: "Release check\n{{request}}" }, examples: ["Run the release readiness ceremony"] });
    const result = await scout.query.run("Show details about DEMO-1042, and please prepare it carefully for release");
    expect(result.plan.map(({ id }) => id)).toEqual(["ticket_details", "release_check"]);
    expect(result.plan[1]?.reason).toContain("assistant classified unresolved fragment");
    expect(result.trace).toContainEqual(expect.objectContaining({ label: "Assistant", value: expect.stringContaining("classified unresolved request text") }));
    scout.close(); await rm(root, { recursive: true, force: true });
  });

  it("answers knowledge-style questions from matching prompt and stored-result history before general AI", async () => {
    const root = await mkdtemp(join(tmpdir(), "scout-query-history-"));
    const scout = createScout({ dataRoot: root, loadEnvFile: false, env: {}, assistantProvider: new ClassifyingProvider() });
    const sessionId = scout.memory.ensureSession(undefined, "Make Rules enable/disable look like Intents and remove the Usage date.");
    const interactionId = scout.memory.recordInteraction({
      sessionId,
      question: "Make Rules enable/disable look like Intents and remove the Usage date.",
      plan: [],
      context: {},
      result: { summary: "Refactored Rules and Intents to share the same accessible management switch. Added regression assertions for no Status/date plus green/red enabled/disabled toggling and restoration." },
      providerUsed: "codex",
    });

    const byPrompt = await scout.query.run("what do you know about Make Rules enable/disable?");
    expect(byPrompt.outputTitle).toBe("Relevant history");
    expect(byPrompt.output).toContain("Refactored Rules and Intents");
    expect(byPrompt.output).toContain(`[Open full history item](http://127.0.0.1:3721/history/${sessionId}/${interactionId})`);
    expect(byPrompt.output).not.toBe("General fixture answer");
    expect(byPrompt.history).toEqual([expect.objectContaining({ id: interactionId, sessionId, url: `http://127.0.0.1:3721/history/${sessionId}/${interactionId}` })]);
    expect(byPrompt.trace).toContainEqual({ label: "History", value: expect.stringContaining(`http://127.0.0.1:3721/history/${sessionId}/${interactionId}`) });

    const byResult = await scout.query.run("what do you know status/date plus green/red toggle");
    expect(byResult.outputTitle).toBe("Relevant history");
    expect(byResult.history[0]).toMatchObject({ id: interactionId, sessionId });
    expect(byResult.output).toContain("green/red enabled/disabled toggling");

    const unrelated = await scout.query.run("Explain dependency injection");
    expect(unrelated.output).toBe("General fixture answer");
    expect(unrelated.history).toEqual([]);
    scout.close();
    await rm(root, { recursive: true, force: true });
  });

  it("renders stored Markdown output as a plain history excerpt instead of a nested heading", async () => {
    const root = await mkdtemp(join(tmpdir(), "scout-query-history-markdown-"));
    const scout = createScout({ dataRoot: root, loadEnvFile: false, env: {}, assistantProvider: new ClassifyingProvider() });
    const sessionId = scout.memory.ensureSession(undefined, "Prepare storefront performance handover");
    scout.memory.recordInteraction({
      sessionId,
      question: "Prepare storefront performance handover",
      plan: [],
      context: {},
      result: { output: "### Task\n\n**Status:** In Progress\n\n- Verify cached output\n- Record the handover" },
    });

    const result = await scout.query.run("what do we know about storefront performance handover?");
    const html = renderMarkdown(result.output);
    expect(result.outputTitle).toBe("Relevant history");
    expect(html).toContain("<h3>Prepare storefront performance handover</h3>");
    expect(html).toContain("<p>Task · Status: In Progress · Verify cached output · Record the handover</p>");
    expect(html).not.toContain("<h3>Task");
    expect(html).not.toContain("<strong>Status:");
    scout.close();
    await rm(root, { recursive: true, force: true });
  });
});
