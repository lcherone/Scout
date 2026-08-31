import { z } from "zod";
import type { ScoutServices } from "./app.js";
import { intentSchema } from "./intents.js";
import { planIntents } from "./planner.js";
import { ruleSchema } from "./rules.js";
import { extractSymbols, type WorkSymbol } from "./symbols.js";
import { toolDefinitionSchema } from "./tool-registry.js";

const reference = z.string().trim().min(1).max(500);
const clientContext = z.object({
  client: z.string().trim().min(1).max(80).default("codex"),
  taskId: z.string().trim().max(160).optional(),
  evidence: z.string().trim().max(1000).optional(),
});

const schemas = {
  contextBuild: z.object({ query: z.string().trim().min(1).max(10_000), cwd: z.string().trim().max(2000).optional(), refresh: z.enum(["never", "auto", "force"]).default("auto"), references: z.array(reference).max(20).default([]) }),
  contextResolve: z.object({ reference, refresh: z.enum(["never", "auto", "force"]).default("auto") }),
  exactReference: z.object({ reference }),
  entityUpsert: z.object({ kind: z.string().trim().min(1).max(80), canonicalKey: z.string().trim().min(2).max(500), name: z.string().trim().min(1).max(300), title: z.string().trim().max(500).optional(), data: z.record(z.string(), z.unknown()).default({}), provenance: clientContext.default({ client: "codex" }) }),
  factAdd: z.object({ entity: reference, category: z.string().trim().min(1).max(120), text: z.string().trim().min(1).max(10_000), provenance: clientContext.default({ client: "codex" }) }),
  factUpdate: z.object({ factId: z.string().uuid(), category: z.string().trim().min(1).max(120), text: z.string().trim().min(1).max(10_000), provenance: clientContext.default({ client: "codex" }) }),
  factRemove: z.object({ factId: z.string().uuid() }),
  link: z.object({ from: reference, relation: z.string().trim().min(1).max(120).regex(/^[a-z][a-z0-9_:-]*$/), to: reference, provenance: clientContext.default({ client: "codex" }) }),
  unlink: z.object({ relationshipId: z.string().uuid() }),
  id: z.object({ id: z.string().trim().min(1).max(160) }),
  definition: z.object({ definition: z.record(z.string(), z.unknown()) }),
  ruleSuggestion: z.object({
    instruction: z.string().trim().min(4).max(10_000),
    name: z.string().trim().min(2).max(100).optional(),
    scope: z.enum(["global", "intent", "project", "repository", "person", "tool"]).default("global"),
    targets: z.array(z.string().trim().min(1).max(160)).max(30).default([]),
    priority: z.number().int().min(-100).max(100).default(0),
  }),
  intentTest: z.object({ definition: z.record(z.string(), z.unknown()).optional(), id: z.string().optional(), text: z.string().trim().min(1).max(10_000) }),
  ruleTest: z.object({ definition: z.record(z.string(), z.unknown()).optional(), id: z.string().optional(), context: z.object({ intents: z.array(z.string()).default([]), projects: z.array(z.string()).default([]), repositories: z.array(z.string()).default([]), people: z.array(z.string()).default([]), tools: z.array(z.string()).default([]) }) }),
  toolTest: z.object({ definition: z.record(z.string(), z.unknown()).optional(), id: z.string().optional(), action: z.string().trim().min(1), target: z.string().trim().min(1) }),
  toolRun: z.object({ id: z.string().trim().min(1), action: z.string().trim().min(1), target: z.string().trim().min(1), approved: z.boolean().default(false) }),
  toggle: z.object({ id: z.string().trim().min(1) }),
  interactionRecord: z.object({ sessionId: z.string().uuid().optional(), parentInteractionId: z.string().uuid().optional(), question: z.string().trim().min(1).max(10_000), summary: z.string().trim().min(1).max(10_000), entities: z.array(z.string().trim().min(1).max(500)).max(100).default([]), client: z.string().trim().min(1).max(80).default("codex") }),
};

export interface McpToolDefinition {
  name: string;
  description: string;
  inputSchema: z.ZodObject<any>;
  readOnly: boolean;
}

const tool = (name: string, description: string, inputSchema: z.ZodObject<any>, readOnly = true): McpToolDefinition => ({ name, description, inputSchema, readOnly });

export const mcpToolDefinitions: McpToolDefinition[] = [
  tool("context.build", "Build narrowly scoped task context. Only exact MCP-exposed Knowledge references are included; force refresh may update local source memory.", schemas.contextBuild, false),
  tool("context.resolve", "Resolve one exact source symbol. Newly recovered Knowledge remains private.", schemas.contextResolve, false),
  tool("context.trace", "Explain the deterministic plan and exact exposed references used for a task.", schemas.contextBuild),
  tool("memory.search", "Check one exact entity ID, canonical key or exposed alias without enumerating Knowledge.", schemas.exactReference),
  tool("memory.get", "Get one exact MCP-exposed Knowledge projection.", schemas.exactReference),
  tool("memory.upsert", "Create or update a private Knowledge entity with agent provenance.", schemas.entityUpsert, false),
  tool("memory.add_fact", "Add a private durable fact to an exact entity.", schemas.factAdd, false),
  tool("memory.update_fact", "Update a private agent-authored fact.", schemas.factUpdate, false),
  tool("memory.remove_fact", "Remove a private agent-authored fact.", schemas.factRemove, false),
  tool("memory.link", "Create a private relationship between two exact entities.", schemas.link, false),
  tool("memory.unlink", "Remove a private relationship by exact ID.", schemas.unlink, false),
  ...["entities.get", "entities.links", "projects.get", "tickets.get", "pull_requests.get", "people.get"].map((name) => tool(name, "Read one exact MCP-exposed entity projection.", schemas.exactReference)),
  ...["intents.list", "rules.list", "tools.list"].map((name) => tool(name, `List Scout ${name.split(".")[0]} configuration.`, z.object({}))),
  ...["intents.get", "rules.get", "tools.get"].map((name) => tool(name, `Get one Scout ${name.split(".")[0]} configuration item.`, schemas.id)),
  ...["intents.create", "intents.update"].map((name) => tool(name, "Validate and persist an intent definition.", schemas.definition, false)),
  tool("intents.enable", "Enable a validated intent.", schemas.toggle, false),
  tool("intents.disable", "Disable an intent.", schemas.toggle, false),
  tool("intents.validate", "Validate an intent without persistence.", schemas.definition),
  tool("intents.test", "Mock-test an intent without external calls.", schemas.intentTest),
  ...["rules.create", "rules.update"].map((name) => tool(name, "Validate and persist a rule definition.", schemas.definition, false)),
  tool("rules.suggest", "Remember a natural-language coding constraint as a durable disabled rule suggestion for review. Repeated identical suggestions are deduplicated and suggestions are never enabled automatically.", schemas.ruleSuggestion, false),
  tool("rules.enable", "Enable a validated rule.", schemas.toggle, false),
  tool("rules.disable", "Disable a rule.", schemas.toggle, false),
  tool("rules.validate", "Validate a rule without persistence.", schemas.definition),
  tool("rules.test", "Preview rule matching without persistence.", schemas.ruleTest),
  ...["tools.create", "tools.update"].map((name) => tool(name, "Validate and persist a tool registration. Unsupported tools remain disabled.", schemas.definition, false)),
  tool("tools.enable", "Enable a supported, tested tool registration.", schemas.toggle, false),
  tool("tools.disable", "Disable a tool registration.", schemas.toggle, false),
  tool("tools.validate", "Validate a tool definition without persistence.", schemas.definition),
  tool("tools.test", "Mock-test a tool action and exact shell:false execution contract.", schemas.toolTest),
  tool("tools.run", "Run a validated registered tool subject to its safety mode.", schemas.toolRun, false),
  tool("interactions.record", "Record a concise Codex work result without exposing credentials.", schemas.interactionRecord, false),
  tool("interactions.get", "Get one exact interaction summary by ID.", schemas.id),
];

const unavailable = () => ({ available: false, message: "No MCP-exposed Knowledge matched this exact reference." });

function symbolReferences(symbols: WorkSymbol[]): string[] {
  return symbols.flatMap((symbol) => {
    if (symbol.type === "jira_ticket") return [symbol.key, `jira:${symbol.key}`];
    if (symbol.type === "github_pull_request") return [`github:${symbol.owner}/${symbol.repository}#${symbol.number}`.toLowerCase()];
    if (symbol.type === "github_repository") return [`github:${symbol.owner}/${symbol.repository}`.toLowerCase()];
    if (symbol.type === "known_alias") return [symbol.key, symbol.entityId];
    return [`tool:${symbol.key}`];
  });
}

export class ScoutMcpService {
  constructor(private readonly services: ScoutServices) {}

  listTools(): McpToolDefinition[] { return mcpToolDefinitions; }

  async call(name: string, input: unknown): Promise<unknown> {
    switch (name) {
      case "context.build": return this.buildContext(schemas.contextBuild.parse(input));
      case "context.trace": {
        const parsed = schemas.contextBuild.parse(input);
        const context = await this.buildContext({ ...parsed, refresh: "never" });
        return { query: context.query, plan: context.plan, references: context.references, includedEntityIds: context.knowledge.map(({ id }) => id), policy: context.policy };
      }
      case "context.resolve": return this.resolveContext(schemas.contextResolve.parse(input));
      case "memory.search":
      case "memory.get": return this.readExact(schemas.exactReference.parse(input).reference);
      case "memory.upsert": return this.upsertEntity(schemas.entityUpsert.parse(input));
      case "memory.add_fact": return this.addFact(schemas.factAdd.parse(input));
      case "memory.update_fact": return this.updateFact(schemas.factUpdate.parse(input));
      case "memory.remove_fact": return this.removeFact(schemas.factRemove.parse(input));
      case "memory.link": return this.link(schemas.link.parse(input));
      case "memory.unlink": return this.unlink(schemas.unlink.parse(input));
      case "entities.get": return this.readExact(schemas.exactReference.parse(input).reference);
      case "entities.links": {
        const result = this.readExact(schemas.exactReference.parse(input).reference);
        return "record" in result ? { available: true, entityId: result.record.id, relationships: result.record.relationships } : result;
      }
      case "projects.get": return this.readKind(input, "project");
      case "tickets.get": return this.readKind(input, "jira_ticket");
      case "pull_requests.get": return this.readKind(input, "github_pull_request");
      case "people.get": return this.readKind(input, "person");
      case "intents.list": return { intents: this.services.intents.list() };
      case "intents.get": return this.configGet(this.services.intents.get(schemas.id.parse(input).id));
      case "intents.create":
      case "intents.update": return { intent: this.services.intents.save(intentSchema.parse(schemas.definition.parse(input).definition)) };
      case "intents.enable": return { intent: this.services.intents.setEnabled(schemas.toggle.parse(input).id, true) };
      case "intents.disable": return { intent: this.services.intents.setEnabled(schemas.toggle.parse(input).id, false) };
      case "intents.validate": return this.validation(intentSchema.safeParse(schemas.definition.parse(input).definition));
      case "intents.test": return this.testIntent(schemas.intentTest.parse(input));
      case "rules.list": return { rules: this.services.rules.list().map(({ filename: _filename, ...rule }) => rule) };
      case "rules.get": return this.configGet(this.services.rules.get(schemas.id.parse(input).id), "filename");
      case "rules.create":
      case "rules.update": return { rule: this.without(this.services.rules.save(ruleSchema.parse(schemas.definition.parse(input).definition)), "filename") };
      case "rules.suggest": return this.suggestRule(schemas.ruleSuggestion.parse(input));
      case "rules.enable": return { rule: this.without(this.services.rules.setEnabled(schemas.toggle.parse(input).id, true), "filename") };
      case "rules.disable": return { rule: this.without(this.services.rules.setEnabled(schemas.toggle.parse(input).id, false), "filename") };
      case "rules.validate": return this.validation(ruleSchema.safeParse(schemas.definition.parse(input).definition));
      case "rules.test": return this.testRule(schemas.ruleTest.parse(input));
      case "tools.list": return { tools: this.services.toolRegistry.list() };
      case "tools.get": return this.configGet(this.services.toolRegistry.get(schemas.id.parse(input).id));
      case "tools.create":
      case "tools.update": return { tool: this.services.toolRegistry.save(toolDefinitionSchema.parse(schemas.definition.parse(input).definition)) };
      case "tools.enable": return { tool: this.services.toolRegistry.setEnabled(schemas.toggle.parse(input).id, true) };
      case "tools.disable": return { tool: this.services.toolRegistry.setEnabled(schemas.toggle.parse(input).id, false) };
      case "tools.validate": return this.validation(toolDefinitionSchema.safeParse(schemas.definition.parse(input).definition));
      case "tools.test": return this.testTool(schemas.toolTest.parse(input));
      case "tools.run": {
        const request = schemas.toolRun.parse(input);
        return { result: await this.services.toolRegistry.run(request.id, request.action, request.target, request.approved) };
      }
      case "interactions.record": return this.recordInteraction(schemas.interactionRecord.parse(input));
      case "interactions.get": return this.getInteraction(schemas.id.parse(input).id);
      default: throw new Error(`Unknown MCP tool: ${name}`);
    }
  }

  private async buildContext(input: z.infer<typeof schemas.contextBuild>) {
    const symbols = extractSymbols(input.query, this.services.memory.listMcpAliases());
    if (input.refresh === "force") await this.refreshSymbols(symbols);
    const plan = planIntents(input.query, symbols, this.services.intents.list());
    const references = [...new Set([...input.references, ...symbolReferences(symbols)])];
    const knowledge = references.map((item) => this.services.memory.getMcpKnowledge(item)).filter((item): item is NonNullable<typeof item> => Boolean(item));
    const uniqueKnowledge = [...new Map(knowledge.map((item) => [item.id, item])).values()];
    const ruleContext = {
      intents: plan.operations.map(({ id }) => id),
      projects: uniqueKnowledge.filter(({ kind }) => kind === "project").flatMap(({ canonicalKey, name }) => [canonicalKey.replace(/^project:/, ""), name]),
      repositories: uniqueKnowledge.filter(({ kind }) => kind === "github_repository").map(({ name }) => name),
      people: uniqueKnowledge.filter(({ kind }) => kind === "person").map(({ name }) => name),
      tools: symbols.filter((symbol) => symbol.type === "tool").map(({ key }) => key),
    };
    return {
      query: input.query,
      cwd: input.cwd,
      refresh: input.refresh,
      symbols,
      plan,
      references,
      knowledge: uniqueKnowledge,
      rules: this.services.rules.match(ruleContext).map(({ filename: _filename, usage: _usage, ...rule }) => rule),
      policy: "Exact MCP-exposed Knowledge only. Source payloads, snapshots and interactions are excluded. MCP writes remain private.",
      instructions: "If required context is absent, call context.resolve with one exact symbol. Write durable discoveries with memory.add_fact or memory.link; they remain private until reviewed in Scout.",
    };
  }

  private async refreshSymbols(symbols: WorkSymbol[]) {
    for (const symbol of symbols) {
      if (symbol.type === "jira_ticket") await this.services.query.run(`show details about ${symbol.key}`);
      if (symbol.type === "github_pull_request") await this.services.query.run(`review https://github.com/${symbol.owner}/${symbol.repository}/pull/${symbol.number}`);
    }
  }

  private async resolveContext(input: z.infer<typeof schemas.contextResolve>) {
    const exposed = this.services.memory.getMcpKnowledge(input.reference);
    if (exposed) return { available: true, record: exposed, recovered: false };
    if (input.refresh !== "never") {
      const jira = /^([A-Z][A-Z0-9]+-\d+)$/i.exec(input.reference.trim());
      const pull = /^https?:\/\/github\.com\/([^/]+)\/([^/]+)\/pull\/(\d+)$/i.exec(input.reference.trim());
      if (jira) await this.services.query.run(`show details about ${jira[1]!.toUpperCase()}`);
      else if (pull) await this.services.query.run(`review ${input.reference.trim()}`);
    }
    return unavailable();
  }

  private readExact(value: string) {
    const record = this.services.memory.getMcpKnowledge(value);
    return record ? { available: true, record } : unavailable();
  }

  private readKind(input: unknown, kind: string) {
    const result = this.readExact(schemas.exactReference.parse(input).reference);
    if (!("record" in result) || result.record.kind !== kind) return unavailable();
    return result;
  }

  private upsertEntity(input: z.infer<typeof schemas.entityUpsert>) {
    const existing = this.services.memory.findEntityReference(input.canonicalKey);
    if (existing?.mcpExposed) throw new Error("MCP cannot modify an exposed entity identity. Edit it in Scout Knowledge.");
    const entity = existing
      ? this.services.memory.updateEntity(existing.id, { kind: input.kind, canonicalKey: input.canonicalKey, name: input.name, title: input.title, data: { ...input.data, provenance: input.provenance }, mcpExposed: false }, "agent")
      : this.services.memory.createEntity({ kind: input.kind, canonicalKey: input.canonicalKey, name: input.name, title: input.title, data: { ...input.data, provenance: input.provenance }, mcpExposed: false }, "agent");
    return { id: entity.id, private: true, message: "Saved privately. Exposure can only be changed in Scout Knowledge." };
  }

  private addFact(input: z.infer<typeof schemas.factAdd>) {
    const entity = this.services.memory.findEntityReference(input.entity);
    if (!entity) throw new Error("Exact target entity was not found.");
    const factId = this.services.memory.saveFact(entity.id, { category: input.category, text: input.text, data: { provenance: input.provenance }, mcpExposed: false }, undefined, "agent");
    return { factId, entityId: entity.id, private: true };
  }

  private updateFact(input: z.infer<typeof schemas.factUpdate>) {
    const fact = this.services.memory.getFact(input.factId);
    if (!fact || fact.origin !== "agent" || fact.mcpExposed) throw new Error("Only private agent-authored facts can be updated through MCP.");
    this.services.memory.saveFact(fact.entityId, { category: input.category, text: input.text, data: { provenance: input.provenance }, mcpExposed: false }, fact.id, "agent");
    return { factId: fact.id, private: true };
  }

  private removeFact(input: z.infer<typeof schemas.factRemove>) {
    const fact = this.services.memory.getFact(input.factId);
    if (!fact || fact.origin !== "agent" || fact.mcpExposed) throw new Error("Only private agent-authored facts can be removed through MCP.");
    this.services.memory.deleteFact(fact.entityId, fact.id, "agent");
    return { removed: true };
  }

  private link(input: z.infer<typeof schemas.link>) {
    const from = this.services.memory.findEntityReference(input.from);
    const to = this.services.memory.findEntityReference(input.to);
    if (!from || !to) throw new Error("Both exact entity references must exist before linking.");
    const relationshipId = this.services.memory.saveRelationship(from.id, { relation: input.relation, toEntityId: to.id, mcpExposed: false }, undefined, "agent");
    return { relationshipId, private: true };
  }

  private unlink(input: z.infer<typeof schemas.unlink>) {
    const relationship = this.services.memory.getRelationship(input.relationshipId);
    if (!relationship || relationship.mcpExposed) throw new Error("Only a private relationship can be removed through MCP.");
    this.services.memory.deleteRelationship(relationship.id, "agent");
    return { removed: true };
  }

  private validation(result: z.ZodSafeParseResult<any>) {
    return result.success ? { valid: true, value: result.data } : { valid: false, issues: result.error.issues.map((issue) => ({ path: issue.path.join("."), message: issue.message })) };
  }

  private testIntent(input: z.infer<typeof schemas.intentTest>) {
    const definition = input.definition ?? this.services.intents.get(input.id ?? "");
    if (!definition) throw new Error("Intent not found.");
    return this.services.intents.test(definition, input.text, extractSymbols(input.text, this.services.memory.listAliases()));
  }

  private testRule(input: z.infer<typeof schemas.ruleTest>) {
    const definition = input.definition ?? this.services.rules.get(input.id ?? "");
    if (!definition) throw new Error("Rule not found.");
    return this.services.rules.preview(definition, input.context);
  }

  private suggestRule(input: z.infer<typeof schemas.ruleSuggestion>) {
    if (input.scope !== "global" && input.targets.length === 0) throw new Error("Scoped rule suggestions need at least one exact target.");
    const targets = input.scope === "global" ? [] : input.targets;
    const duplicate = this.services.rules.list().find((rule) => rule.scope === input.scope
      && rule.body === input.instruction
      && [...rule.targets].sort().join("\n") === [...targets].sort().join("\n"));
    if (duplicate) return {
      rule: this.without(duplicate, "filename"),
      suggested: true,
      saved: false,
      duplicate: true,
      requiresReview: !duplicate.enabled,
      message: duplicate.enabled ? "An identical enabled rule already exists." : "An identical disabled rule suggestion already exists and remains ready for review.",
    };

    const name = input.name ?? input.instruction.replace(/\s+/g, " ").slice(0, 100);
    const words = name.toLowerCase().match(/[a-z0-9]+/g)?.slice(0, 8) ?? [];
    let baseId = words.join("-").slice(0, 64).replace(/-+$/g, "");
    if (!/^[a-z]/.test(baseId)) baseId = `rule-${baseId}`.slice(0, 64).replace(/-+$/g, "");
    if (baseId.length < 2) baseId = "remembered-guidance";
    let id = baseId;
    for (let suffix = 2; this.services.rules.get(id); suffix += 1) {
      const ending = `-${suffix}`;
      id = `${baseId.slice(0, 64 - ending.length).replace(/-+$/g, "")}${ending}`;
    }
    const rule = this.services.rules.save({ id, name, enabled: false, priority: input.priority, scope: input.scope, targets, body: input.instruction });
    return {
      rule: this.without(rule, "filename"),
      suggested: true,
      saved: true,
      duplicate: false,
      requiresReview: true,
      message: "Saved as a disabled rule suggestion. Review and test it in Scout Rules, then enable it explicitly.",
    };
  }

  private testTool(input: z.infer<typeof schemas.toolTest>) {
    if (!input.definition && input.id) return this.services.toolRegistry.testSaved(input.id, input.action, input.target);
    const definition = input.definition;
    if (!definition) throw new Error("Tool not found.");
    return this.services.toolRegistry.test(definition, input.action, input.target);
  }

  private configGet(value: unknown, omit?: string) { return value ? { found: true, value: omit ? this.without(value as Record<string, unknown>, omit) : value } : { found: false }; }
  private without<T extends Record<string, any>>(value: T, key: string) { const { [key]: _omitted, ...rest } = value; return rest; }

  private recordInteraction(input: z.infer<typeof schemas.interactionRecord>) {
    const sessionId = this.services.memory.ensureSession(input.sessionId, input.question);
    const interactionId = this.services.memory.recordInteraction({ sessionId, parentInteractionId: input.parentInteractionId, question: input.question, plan: [], context: { entityReferences: input.entities }, result: { summary: input.summary }, providerUsed: input.client });
    return { interactionId, sessionId };
  }

  private getInteraction(id: string) {
    const interaction = this.services.memory.getInteraction(id);
    if (!interaction) return { found: false };
    const summary = interaction.result && typeof interaction.result === "object" ? (interaction.result as Record<string, unknown>).summary : undefined;
    return { found: true, interaction: { id: interaction.id, sessionId: interaction.sessionId, parentInteractionId: interaction.parentInteractionId, question: interaction.question, summary, providerUsed: interaction.providerUsed, createdAt: interaction.createdAt } };
  }
}
