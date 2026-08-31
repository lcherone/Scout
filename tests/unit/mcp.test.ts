import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { afterEach, describe, expect, it } from "vitest";
import { createScout, type ScoutServices } from "../../src/app.js";
import { ScoutMcpService } from "../../src/mcp.js";
import { createMcpServer } from "../../src/mcp-server.js";

const cleanups: Array<() => Promise<void>> = [];
afterEach(async () => { while (cleanups.length) await cleanups.pop()!(); });

async function temporaryScout() {
  const root = await mkdtemp(join(tmpdir(), "scout-mcp-"));
  const scout = createScout({ dataRoot: root, loadEnvFile: false, env: {} });
  cleanups.push(async () => { scout.close(); await rm(root, { recursive: true, force: true }); });
  return scout;
}

function exposeEntity(scout: ScoutServices, canonicalKey: string) {
  const entity = scout.memory.findEntityReference(canonicalKey)!;
  scout.memory.updateEntity(entity.id, { kind: entity.kind, canonicalKey: entity.canonicalKey, name: entity.name, title: entity.title, data: entity.data, mcpExposed: true });
  return scout.memory.getEntityDetail(entity.id)!;
}

describe("Scout MCP", () => {
  it("builds context from only exact, separately exposed Knowledge", async () => {
    const scout = await temporaryScout();
    await scout.query.run("show details about DEMO-1042");
    const mcp = new ScoutMcpService(scout);
    expect(await mcp.call("context.build", { query: "work on DEMO-1042" })).toMatchObject({ knowledge: [] });

    let ticket = exposeEntity(scout, "jira:DEMO-1042");
    const ticketAlias = ticket.aliases.find(({ alias }) => alias === "DEMO-1042")!;
    scout.memory.saveAlias(ticket.id, ticketAlias.alias, ticketAlias.id, true);
    const status = ticket.facts.find(({ category }) => category === "status")!;
    scout.memory.saveFact(ticket.id, { category: status.category, text: status.text, mcpExposed: true }, status.id);

    const project = exposeEntity(scout, "project:atlas-demo");
    ticket = scout.memory.getEntityDetail(ticket.id)!;
    const projectLink = ticket.relationships.find(({ relation, entityId }) => relation === "belongs_to" && entityId === project.id)!;
    scout.memory.saveRelationship(ticket.id, { relation: projectLink.relation, toEntityId: project.id, mcpExposed: true }, projectLink.id);

    const unrelated = scout.memory.createEntity({ kind: "project", canonicalKey: "project:unrelated", name: "Unrelated", data: {}, mcpExposed: true });
    scout.memory.saveAlias(unrelated.id, "unrelated", undefined, true);
    const context = await mcp.call("context.build", { query: "work on DEMO-1042", cwd: "/tmp/repository" }) as any;
    expect(context.knowledge).toHaveLength(1);
    expect(context.knowledge[0]).toMatchObject({ canonicalKey: "jira:DEMO-1042", aliases: ["DEMO-1042"], facts: [{ category: "status" }] });
    expect(context.knowledge[0].relationships).toEqual([expect.objectContaining({ relation: "belongs_to", entityId: project.id })]);
    expect(JSON.stringify(context)).not.toContain("Unrelated");
    expect(JSON.stringify(context)).not.toContain("Reduce repeated catalog lookups");
  });

  it("recovers an exact fixture symbol privately, then supports private agent write-back with provenance", async () => {
    const scout = await temporaryScout();
    const mcp = new ScoutMcpService(scout);
    const privateResponse = await mcp.call("context.resolve", { reference: "DEMO-1042", refresh: "force" });
    expect(privateResponse).toEqual({ available: false, message: "No MCP-exposed Knowledge matched this exact reference." });
    let ticket = scout.memory.findEntityReference("jira:DEMO-1042")!;
    expect(ticket.mcpExposed).toBe(false);

    ticket = exposeEntity(scout, "jira:DEMO-1042");
    const alias = scout.memory.getEntityDetail(ticket.id)!.aliases.find(({ alias }) => alias === "DEMO-1042")!;
    scout.memory.saveAlias(ticket.id, alias.alias, alias.id, true);
    expect(await mcp.call("context.resolve", { reference: "DEMO-1042" })).toMatchObject({ available: true, recovered: false });

    const added = await mcp.call("memory.add_fact", { entity: "jira:DEMO-1042", category: "project_convention", text: "Use a cold and warm benchmark.", provenance: { client: "codex", taskId: "task-6777", evidence: "Measured during implementation" } }) as any;
    const fact = scout.memory.getFact(added.factId)!;
    expect(fact).toMatchObject({ origin: "agent", mcpExposed: false, data: { provenance: { client: "codex", taskId: "task-6777" } } });
    expect(JSON.stringify(await mcp.call("context.build", { query: "work on DEMO-1042" }))).not.toContain("cold and warm");

    scout.memory.saveFact(ticket.id, { category: fact.category, text: fact.text, mcpExposed: true }, fact.id);
    expect(JSON.stringify(await mcp.call("context.build", { query: "work on DEMO-1042" }))).toContain("cold and warm");
    expect(scout.memory.getFact(fact.id)?.origin).toBe("agent");
  });

  it("validates tool write-back and requires a successful saved mock before enabling", async () => {
    const scout = await temporaryScout();
    const mcp = new ScoutMcpService(scout);
    const intent = { id: "release_check", name: "Release check", description: "Prepare a release check.", enabled: true, matcher: { phrases: ["release check"], symbols: [] }, requirements: [], output: { type: "template", template: "Check {{request}}" }, examples: ["Run a release check"] };
    expect(await mcp.call("intents.validate", { definition: intent })).toMatchObject({ valid: true });
    await mcp.call("intents.create", { definition: intent });
    expect(await mcp.call("intents.test", { id: "release_check", text: "Run a release check" })).toMatchObject({ matched: true });

    const rule = { id: "release-safe", name: "Release safety", enabled: true, priority: 10, scope: "intent", targets: ["release_check"], body: "Keep the release reversible." };
    await mcp.call("rules.create", { definition: rule });
    expect(await mcp.call("rules.test", { id: "release-safe", context: { intents: ["release_check"] } })).toMatchObject({ matched: true });

    const suggestion = await mcp.call("rules.suggest", {
      instruction: "Do not modify source files when the user asks for investigation only.",
      name: "Keep investigations read-only",
      scope: "global",
      priority: 50,
    }) as any;
    expect(suggestion).toMatchObject({ suggested: true, saved: true, duplicate: false, requiresReview: true, rule: { id: "keep-investigations-read-only", enabled: false, priority: 50 } });
    expect((await mcp.call("context.build", { query: "Investigate DEMO-1042" }) as any).rules).not.toContainEqual(expect.objectContaining({ id: "keep-investigations-read-only" }));
    expect(await mcp.call("rules.suggest", {
      instruction: "Do not modify source files when the user asks for investigation only.",
      name: "A duplicate name is ignored",
      scope: "global",
      priority: 5,
    })).toMatchObject({ saved: false, duplicate: true, requiresReview: true, rule: { id: "keep-investigations-read-only" } });
    await mcp.call("rules.enable", { id: "keep-investigations-read-only" });
    expect((await mcp.call("context.build", { query: "Investigate DEMO-1042" }) as any).rules).toContainEqual(expect.objectContaining({ id: "keep-investigations-read-only", enabled: true }));
    await expect(mcp.call("rules.suggest", { instruction: "Do not merge without approval.", scope: "repository" })).rejects.toThrow(/exact target/);

    const executable = { id: "custom_cli", name: "Custom CLI", description: "Read a custom executable.", enabled: true, type: "cli", command: "custom-cli", actions: { inspect: { mode: "read", args: ["inspect", "{target}"], targetPattern: "^[a-z]+$" } } };
    const saved = await mcp.call("tools.create", { definition: executable }) as any;
    expect(saved.tool).toMatchObject({ enabled: false, supported: true, tested: false });
    await expect(mcp.call("tools.enable", { id: "custom_cli" })).rejects.toThrow(/cannot be enabled/);
    expect(await mcp.call("tools.test", { id: "custom_cli", action: "inspect", target: "site" })).toMatchObject({ passed: true, action: { command: "custom-cli", args: ["inspect", "site"], shell: false } });
    expect(await mcp.call("tools.enable", { id: "custom_cli" })).toMatchObject({ tool: { enabled: true, tested: true } });
    expect(await mcp.call("tools.test", { id: "stoker", action: "list", target: "atlas-demo" })).toMatchObject({ passed: true, action: { command: "vagrant", args: ["ssh", "stack", "--no-tty", "-c", expect.stringContaining("'deployment:list' '-e' 'staging' 'atlas-demo'")], shell: false, mode: "read" } });
  });

  it("negotiates with an MCP client and exposes the registered tool surface", async () => {
    const scout = await temporaryScout();
    const server = createMcpServer(scout);
    const client = new Client({ name: "scout-test", version: "1.0.0" });
    const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
    await server.connect(serverTransport);
    await client.connect(clientTransport);
    const listed = await client.listTools();
    expect(listed.tools.map(({ name }) => name)).toContain("context.build");
    expect(listed.tools.map(({ name }) => name)).toContain("memory.add_fact");
    expect(listed.tools.map(({ name }) => name)).toContain("rules.suggest");
    const suggestion = await client.callTool({ name: "rules.suggest", arguments: { instruction: "Do not change code during investigation-only work.", name: "Keep investigations read-only" } });
    expect(suggestion.structuredContent).toMatchObject({ suggested: true, saved: true, requiresReview: true, rule: { enabled: false, body: "Do not change code during investigation-only work." } });
    const result = await client.callTool({ name: "memory.search", arguments: { reference: "project:missing" } });
    expect(result.structuredContent).toEqual({ available: false, message: "No MCP-exposed Knowledge matched this exact reference." });
    await client.close();
    await server.close();
  });
});
