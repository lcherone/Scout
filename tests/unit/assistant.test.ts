import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { ConfigurationAssistant, FixtureAssistantProvider, NoneAssistantProvider, type AssistantProvider } from "../../src/assistant.js";
import { createScout } from "../../src/app.js";

class TextProvider implements AssistantProvider {
  readonly id = "fixture" as const; readonly available = true;
  constructor(private readonly text: string) {}
  async complete() { return this.text; }
}

describe("configuration assistant review boundary", () => {
  it("returns valid disabled fixture drafts without persisting them", async () => {
    const root = await mkdtemp(join(tmpdir(), "scout-assistant-"));
    const scout = createScout({ dataRoot: root, loadEnvFile: false, env: {}, assistantProvider: new FixtureAssistantProvider() });
    const beforeIntents = await readFile(scout.intents.filename, "utf8");
    const beforeRules = scout.rules.list();
    const intent = await scout.assistant.proposeIntent("Summarise deployments");
    const rule = await scout.assistant.proposeRule("Keep deployment summaries concise");
    const tool = await scout.assistant.proposeTool("Add a tool that can look up a webpage when given a URL");
    expect(intent.enabled).toBe(false); expect(rule.enabled).toBe(false);
    expect(tool).toMatchObject({ enabled: false, type: "http", adapter: "webpage", actions: { read: { mode: "read" } } });
    expect(await readFile(scout.intents.filename, "utf8")).toBe(beforeIntents);
    expect(scout.rules.list()).toEqual(beforeRules);
    scout.close(); await rm(root, { recursive: true, force: true });
  });

  it("rejects malformed and unsafe output and exposes a manual unavailable state", async () => {
    await expect(new ConfigurationAssistant(new TextProvider("not json")).proposeIntent("anything")).rejects.toThrow("malformed JSON");
    await expect(new ConfigurationAssistant(new TextProvider(JSON.stringify({ id: "unsafe", name: "Unsafe", description: "Contains secret content", enabled: true, matcher: { phrases: ["unsafe"], symbols: [] }, requirements: [], output: { type: "template", template: "API_KEY=secret" }, examples: ["unsafe request"] }))).proposeIntent("anything")).rejects.toThrow("unsafe");
    await expect(new ConfigurationAssistant(new TextProvider(JSON.stringify({ id: "shell_intent", name: "Shell intent", description: "Attempt an unsupported primitive.", enabled: true, matcher: { phrases: ["run it"], symbols: [] }, requirements: [], output: { type: "shell", template: "echo hello" }, examples: ["run it"] }))).proposeIntent("anything")).rejects.toThrow();
    await expect(new ConfigurationAssistant(new NoneAssistantProvider()).proposeRule("anything")).rejects.toThrow("unavailable");
  });

  it("answers general fixture queries, declares freshness limits and validates classifications", async () => {
    const assistant = new ConfigurationAssistant(new FixtureAssistantProvider());
    await expect(assistant.answerGeneral("Explain dependency injection")).resolves.toMatchObject({ provider: "fixture", text: expect.stringContaining("Explain dependency injection") });
    await expect(assistant.answerGeneral("What is the weather today?")).resolves.toMatchObject({ provider: "fixture", text: expect.stringContaining("does not have live/current-information access") });
    await expect(assistant.classify("summarise deployments", [{ id: "deployment_summary", name: "Deployment summary", description: "Summarise deployments.", enabled: true, matcher: { phrases: ["summarise deployments"], symbols: [] }, requirements: [], output: { type: "template", template: "Summary" }, examples: ["summarise deployments"] }])).resolves.toMatchObject({ intentIds: ["deployment_summary"] });
  });

  it("keeps AI Knowledge proposals pending until the existing confirmation boundary accepts them", async () => {
    const root = await mkdtemp(join(tmpdir(), "scout-triage-"));
    const scout = createScout({ dataRoot: root, loadEnvFile: false, env: {}, assistantProvider: new FixtureAssistantProvider() });
    const entity = scout.memory.createEntity({ kind: "project", canonicalKey: "project:test", name: "Test project", data: {} });
    const candidates = await scout.assistant.proposeKnowledgeChanges("Remember that delivery ownership should be reviewed", [{ id: entity.id, kind: entity.kind, canonicalKey: entity.canonicalKey, name: entity.name, facts: [] }]);
    const [proposal] = scout.knowledge.createAiProposals(candidates);
    expect(proposal?.status).toBe("pending");
    expect(scout.memory.getEntityDetail(entity.id)?.facts).toHaveLength(0);
    scout.knowledge.acceptProposal(proposal!.id);
    expect(scout.memory.getEntityDetail(entity.id)?.facts).toContainEqual(expect.objectContaining({ origin: "ai", category: "ai_observation" }));
    expect(scout.memory.listKnowledgeChanges()).toEqual(expect.arrayContaining([expect.objectContaining({ action: "accepted", subjectType: "proposal" })]));
    scout.close(); await rm(root, { recursive: true, force: true });
  });
});
