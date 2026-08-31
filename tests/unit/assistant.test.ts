import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import { ConfigurationAssistant, FixtureAssistantProvider, NoneAssistantProvider, OpenAIAssistantProvider, type AssistantProvider } from "../../src/assistant.js";
import { createScout } from "../../src/app.js";

class TextProvider implements AssistantProvider {
  readonly id = "fixture" as const; readonly available = true;
  constructor(private readonly text: string) {}
  async complete() { return this.text; }
}

class CapturingProvider implements AssistantProvider {
  readonly id = "fixture" as const;
  readonly available = true;
  request = "";
  async complete(_kind: Parameters<AssistantProvider["complete"]>[0], request: string) {
    this.request = request;
    return "Concise handover";
  }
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
    const codex = await scout.assistant.proposeTool("Add a Codex CLI tool that can be used to ask questions");
    expect(intent.enabled).toBe(false); expect(rule.enabled).toBe(false);
    expect(tool).toMatchObject({ enabled: false, type: "http", adapter: "webpage", actions: { read: { mode: "read" } } });
    expect(codex).toMatchObject({ enabled: false, type: "cli", command: "codex", actions: { ask: { mode: "read", args: ["exec", "--ephemeral", "--sandbox", "read-only", "{target}"] } } });
    expect(scout.toolRegistry.test(codex, "ask", "Explain dependency injection")).toMatchObject({ passed: true, action: { command: "codex", args: ["exec", "--ephemeral", "--sandbox", "read-only", "Explain dependency injection"], shell: false } });
    expect(await readFile(scout.intents.filename, "utf8")).toBe(beforeIntents);
    expect(scout.rules.list()).toEqual(beforeRules);
    scout.close(); await rm(root, { recursive: true, force: true });
  });

  it("uses an OpenAI strict tool schema and normalizes named actions into the registry shape", async () => {
    const fetchMock = vi.fn(async (_input: string | URL | Request, init?: RequestInit) => {
      const body = JSON.parse(String(init?.body)) as { text: { format: { schema: Record<string, unknown> } } };
      const schema = body.text.format.schema as { properties: Record<string, unknown>; required: string[] };
      expect(schema.required.sort()).toEqual(Object.keys(schema.properties).sort());
      expect(schema.properties.actions).toMatchObject({ type: "array", items: { additionalProperties: false } });
      return new Response(JSON.stringify({ output_text: JSON.stringify({
        id: "codex_cli", name: "Codex CLI", description: "Ask questions through Codex CLI.", enabled: true,
        aliases: ["codex", "codex cli"], triggers: ["ask codex"], type: "cli", command: "codex", adapter: null,
        timeoutMs: 120000, maxOutputBytes: 262144, allowPrivateNetwork: false,
        actions: [{ name: "ask", mode: "read", inputType: "string", description: "Ask Codex one question.", exampleTarget: "Explain this project", args: ["unexpected"], targetPattern: "" }],
      }) }), { status: 200, headers: { "Content-Type": "application/json" } });
    });
    vi.stubGlobal("fetch", fetchMock);
    try {
      const assistant = new ConfigurationAssistant(new OpenAIAssistantProvider("test-key"));
      await expect(assistant.proposeTool("Add a Codex CLI tool that can ask questions")).resolves.toMatchObject({ enabled: false, type: "cli", command: "codex", actions: { ask: { mode: "read", args: ["exec", "--ephemeral", "--sandbox", "read-only", "{target}"], targetPattern: "^[\\s\\S]{1,10000}$" } } });
    } finally {
      vi.unstubAllGlobals();
    }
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

  it("summarises oversized results against the original request while preserving head and tail context", async () => {
    const provider = new CapturingProvider();
    const assistant = new ConfigurationAssistant(provider);
    const source = `HEAD-CONTEXT\n${"x".repeat(120_000)}\nEXPECTED-OUTPUT-AT-TAIL`;
    await expect(assistant.summarise(source, "Prepare a concise client handover")).resolves.toMatchObject({ text: "Concise handover", derived: true });
    expect(provider.request).toContain("User request\nPrepare a concise client handover");
    expect(provider.request).toContain("HEAD-CONTEXT");
    expect(provider.request).toContain("middle source context omitted");
    expect(provider.request).toContain("EXPECTED-OUTPUT-AT-TAIL");
    expect(provider.request.length).toBeLessThanOrEqual(100_000);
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
