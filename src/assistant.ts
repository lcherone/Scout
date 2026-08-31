import { z } from "zod";
import { intentSchema, type IntentDefinition } from "./intents.js";
import { ruleSchema, type RuleDefinition } from "./rules.js";
import { toolDefinitionSchema, type ToolDefinition } from "./tool-registry.js";

export type AssistantTask = "intent" | "rule" | "tool" | "classification" | "general" | "summary" | "knowledge_triage";
export interface AssistantCapabilities {
  currentInformation: boolean;
  external: boolean;
}
export interface AssistantProvider {
  readonly id: "none" | "fixture" | "openai";
  readonly available: boolean;
  readonly capabilities?: AssistantCapabilities;
  complete(kind: AssistantTask, request: string): Promise<string>;
}

export class NoneAssistantProvider implements AssistantProvider {
  readonly id = "none" as const;
  readonly available = false;
  readonly capabilities = { currentInformation: false, external: false } as const;
  async complete(): Promise<string> { throw new Error("The configuration assistant is unavailable. You can still configure this manually."); }
}

export class FixtureAssistantProvider implements AssistantProvider {
  readonly id = "fixture" as const;
  readonly available = true;
  readonly capabilities = { currentInformation: false, external: false } as const;
  async complete(kind: AssistantTask, request: string): Promise<string> {
    if (kind === "general") return `Fixture assistant response\n\n${request}`;
    if (kind === "summary") return request.slice(0, 600);
    if (kind === "classification") {
      const input = classificationRequestSchema.parse(JSON.parse(request));
      const lower = input.text.toLowerCase();
      const match = input.intents.find((intent) => intent.examples.some((example) => lower.includes(example.toLowerCase())) || intent.phrases.some((phrase) => lower.includes(phrase.toLowerCase())));
      return JSON.stringify({ intentIds: match ? [match.id] : [], rationale: match ? `Matched configured intent ${match.id}.` : "No configured intent matched." });
    }
    if (kind === "knowledge_triage") {
      const input = knowledgeTriageRequestSchema.parse(JSON.parse(request));
      const entity = input.entities[0];
      return JSON.stringify({ proposals: entity ? [{ kind: "fact", summary: `Review an AI-suggested note for ${entity.name}.`, evidence: [{ label: "User triage request", reference: input.request }], payload: { entityId: entity.id, entityName: entity.name, category: "ai_observation", text: input.request } }] : [] });
    }
    if (kind === "tool") {
      const codex = /\bcodex\b/i.test(request);
      const webpage = /web|url|page|http/i.test(request);
      return JSON.stringify(codex
        ? { id: "codex_cli", name: "Codex CLI", description: request.slice(0, 500), enabled: false, aliases: ["codex", "codex cli"], triggers: ["ask codex", "use codex cli"], type: "cli", command: "codex", timeoutMs: 120000, maxOutputBytes: 262144, allowPrivateNetwork: false, actions: { ask: { mode: "read", inputType: "string", description: "Ask Codex a question through its non-interactive CLI.", exampleTarget: "Explain this project in one paragraph", args: ["exec", "--ephemeral", "--sandbox", "read-only", "{target}"], targetPattern: "^[\\s\\S]{1,10000}$" } } }
        : webpage
        ? { id: "webpage_lookup", name: "Webpage lookup", description: request.slice(0, 500), enabled: false, aliases: ["webpage lookup"], triggers: ["look up webpage"], type: "http", adapter: "webpage", timeoutMs: 10000, maxOutputBytes: 262144, allowPrivateNetwork: false, actions: { read: { mode: "read", inputType: "url", args: ["GET", "{target}"], targetPattern: "^https?://" } } }
        : { id: "custom_tool", name: request.slice(0, 80), description: request.slice(0, 500), enabled: false, aliases: [], triggers: [], type: "adapter", adapter: "requires_implementation", timeoutMs: 10000, maxOutputBytes: 262144, allowPrivateNetwork: false, actions: { inspect: { mode: "read", inputType: "string", args: ["inspect", "{target}"], targetPattern: "^[a-zA-Z0-9._-]+$" } } });
    }
    const slug = request.toLowerCase().match(/[a-z0-9]+/g)?.slice(0, 5).join(kind === "intent" ? "_" : "-") || `new_${kind}`;
    if (kind === "intent") return JSON.stringify({ id: slug, name: request.slice(0, 60), description: `Matches requests to ${request.toLowerCase()}.`, enabled: false, matcher: { phrases: [request.toLowerCase()], symbols: [] }, requirements: [], output: { type: "template", template: `Configured response\n{{request}}` }, examples: [request] });
    return JSON.stringify({ id: slug.replaceAll("_", "-"), name: request.slice(0, 70), enabled: false, priority: 0, scope: "global", targets: [], body: request });
  }
}

const responseSchema = z.object({ output_text: z.string().optional(), output: z.array(z.object({ type: z.string(), content: z.array(z.object({ type: z.string(), text: z.string().optional() })).optional() })).optional() });

export class OpenAIAssistantProvider implements AssistantProvider {
  readonly id = "openai" as const;
  readonly available = true;
  readonly capabilities = { currentInformation: false, external: true } as const;
  constructor(private readonly apiKey: string, private readonly model = "gpt-5-mini") {}

  async complete(kind: AssistantTask, request: string): Promise<string> {
    const schema = kind === "intent" ? intentJsonSchema : kind === "rule" ? ruleJsonSchema : kind === "tool" ? toolJsonSchema : kind === "classification" ? classificationJsonSchema : kind === "knowledge_triage" ? knowledgeTriageJsonSchema : undefined;
    let response: Response;
    try {
      response = await fetch("https://api.openai.com/v1/responses", {
        method: "POST",
        headers: { Authorization: `Bearer ${this.apiKey}`, "Content-Type": "application/json" },
        signal: AbortSignal.timeout(30_000),
        body: JSON.stringify({
          model: this.model,
          store: false,
          instructions: instructionsFor(kind),
          input: request,
          ...(schema ? { text: { format: { type: "json_schema", name: `scout_${kind}_draft`, strict: true, schema } } } : {}),
        }),
      });
    } catch (error) {
      if (error instanceof Error && error.name === "TimeoutError") throw new Error("OpenAI configuration assistant timed out. Nothing was saved.");
      throw error;
    }
    if (!response.ok) {
      const detail = await response.json().catch(() => undefined) as { error?: { message?: string } } | undefined;
      const message = detail?.error?.message?.replace(/sk-[a-z0-9_-]+/gi, "[redacted]").slice(0, 500);
      throw new Error(`OpenAI ${kind.replaceAll("_", " ")} request failed (${response.status})${message ? `: ${message}` : "."}`);
    }
    const payload = responseSchema.parse(await response.json());
    const text = payload.output_text ?? payload.output?.flatMap((item) => item.content ?? []).find((item) => item.type === "output_text")?.text;
    if (!text) throw new Error("OpenAI returned no configuration draft.");
    return text;
  }
}

function instructionsFor(kind: AssistantTask): string {
  if (kind === "tool") return "Propose one disabled Scout tool registration. Return actions as an array of named actions. Prefer adapter webpage for public URL reading. When explicitly asked for a Codex CLI question tool, use type cli, command codex, no adapter, one read action named ask, and arguments exec, --ephemeral, --sandbox, read-only, {target}. Never include credentials, shell syntax, executable paths, or dangerous/write actions. Unsupported custom adapters must use adapter requires_implementation.";
  if (kind === "intent" || kind === "rule") return `Propose one disabled Scout ${kind} configuration. Use only the supplied schema. Do not include executable code, shell commands, secrets, URLs, or filesystem paths.`;
  if (kind === "classification") return "Classify only the unresolved request text against the supplied Scout intent IDs. Return only IDs from that list. Do not answer the request.";
  if (kind === "knowledge_triage") return "Propose reviewed Scout Knowledge changes only. Every proposal needs concise evidence. Never claim unsupported facts, include secrets, or mutate source evidence.";
  if (kind === "summary") return "Summarise the supplied oversized context for the user's request. Lead with the outcome or recommended next action. Preserve confirmed decisions, requirements, material evidence and provenance references. Include implementation or verification state, blockers or unknowns, and the next owner/action only when supported. Omit empty sections, repetition and low-value detail. Never invent facts. The surrounding application labels the result as a derived summary.";
  return "Answer the user's general question directly. You have no live search or current-information capability. Do not claim freshness and do not infer or include unrelated work context.";
}

const intentJsonSchema = {
  type: "object", additionalProperties: false,
  properties: {
    id: { type: "string", pattern: "^[a-z][a-z0-9_]{1,63}$" }, name: { type: "string", minLength: 2 }, description: { type: "string", minLength: 4 }, enabled: { type: "boolean" },
    matcher: {
      type: "object", additionalProperties: false,
      properties: {
        phrases: { type: "array", minItems: 1, items: { type: "string", minLength: 2 } },
        symbols: { type: "array", items: { type: "string", enum: ["jira_ticket", "github_pull_request", "github_repository", "tool", "known_alias"] } },
      },
      required: ["phrases", "symbols"],
    },
    requirements: { type: "array", items: { type: "string" } },
    output: { type: "object", additionalProperties: false, properties: { type: { type: "string", enum: ["template"] }, template: { type: "string" } }, required: ["type", "template"] },
    examples: { type: "array", minItems: 1, items: { type: "string", minLength: 2 } },
  },
  required: ["id", "name", "description", "enabled", "matcher", "requirements", "output", "examples"],
} as const;
const ruleJsonSchema = {
  type: "object", additionalProperties: false,
  properties: { id: { type: "string", pattern: "^[a-z][a-z0-9-]{1,63}$" }, name: { type: "string", minLength: 2 }, enabled: { type: "boolean" }, priority: { type: "integer", minimum: -100, maximum: 100 }, scope: { type: "string", enum: ["global", "intent", "project", "repository", "person", "tool"] }, targets: { type: "array", items: { type: "string", minLength: 1 } }, body: { type: "string", minLength: 4 } },
  required: ["id", "name", "enabled", "priority", "scope", "targets", "body"],
} as const;
const toolJsonSchema = {
  type: "object", additionalProperties: false,
  properties: {
    id: { type: "string", pattern: "^[a-z][a-z0-9_-]{1,63}$" }, name: { type: "string", minLength: 2 }, description: { type: "string", minLength: 4 }, enabled: { type: "boolean" },
    aliases: { type: "array", items: { type: "string", minLength: 2 } }, triggers: { type: "array", items: { type: "string", minLength: 2 } }, type: { type: "string", enum: ["cli", "http", "adapter"] },
    command: { type: ["string", "null"] }, adapter: { type: ["string", "null"] }, timeoutMs: { type: "integer", minimum: 250, maximum: 120000 }, maxOutputBytes: { type: "integer", minimum: 1024, maximum: 2000000 }, allowPrivateNetwork: { type: "boolean" },
    actions: {
      type: "array", minItems: 1, maxItems: 10,
      items: {
        type: "object", additionalProperties: false,
        properties: {
          name: { type: "string", pattern: "^[a-z][a-z0-9_-]*$" }, mode: { type: "string", enum: ["read"] }, inputType: { type: "string", enum: ["string", "slug", "path", "url"] },
          description: { type: "string", minLength: 1 }, exampleTarget: { type: "string", minLength: 1 }, args: { type: "array", minItems: 1, items: { type: "string", minLength: 1 } }, targetPattern: { type: "string", minLength: 1 },
        },
        required: ["name", "mode", "inputType", "description", "exampleTarget", "args", "targetPattern"],
      },
    },
  },
  required: ["id", "name", "description", "enabled", "aliases", "triggers", "type", "command", "adapter", "timeoutMs", "maxOutputBytes", "allowPrivateNetwork", "actions"],
} as const;

const classificationJsonSchema = {
  type: "object", additionalProperties: false,
  properties: {
    intentIds: { type: "array", items: { type: "string" } },
    rationale: { type: "string" },
  },
  required: ["intentIds", "rationale"],
} as const;

const evidenceJsonSchema = {
  type: "object", additionalProperties: false,
  properties: { label: { type: "string" }, reference: { type: "string" } },
  required: ["label", "reference"],
} as const;

const knowledgeTriageJsonSchema = {
  type: "object", additionalProperties: false,
  properties: {
    proposals: {
      type: "array", maxItems: 10,
      items: { anyOf: [
        {
          type: "object", additionalProperties: false,
          properties: { kind: { type: "string", const: "fact" }, summary: { type: "string" }, evidence: { type: "array", minItems: 1, items: evidenceJsonSchema }, payload: { type: "object", additionalProperties: false, properties: { entityId: { type: "string" }, entityName: { type: "string" }, category: { type: "string" }, text: { type: "string" } }, required: ["entityId", "entityName", "category", "text"] } },
          required: ["kind", "summary", "evidence", "payload"],
        },
        {
          type: "object", additionalProperties: false,
          properties: { kind: { type: "string", const: "relationship" }, summary: { type: "string" }, evidence: { type: "array", minItems: 1, items: evidenceJsonSchema }, payload: { type: "object", additionalProperties: false, properties: { fromEntityId: { type: "string" }, relation: { type: "string" }, toEntityId: { type: "string" } }, required: ["fromEntityId", "relation", "toEntityId"] } },
          required: ["kind", "summary", "evidence", "payload"],
        },
        {
          type: "object", additionalProperties: false,
          properties: { kind: { type: "string", const: "entity_update" }, summary: { type: "string" }, evidence: { type: "array", minItems: 1, items: evidenceJsonSchema }, payload: { type: "object", additionalProperties: false, properties: { entityId: { type: "string" }, canonicalKey: { type: "string" }, name: { type: "string" }, title: { type: "string" } }, required: ["entityId", "canonicalKey", "name", "title"] } },
          required: ["kind", "summary", "evidence", "payload"],
        },
        {
          type: "object", additionalProperties: false,
          properties: { kind: { type: "string", const: "merge" }, summary: { type: "string" }, evidence: { type: "array", minItems: 1, items: evidenceJsonSchema }, payload: { type: "object", additionalProperties: false, properties: { sourceEntityId: { type: "string" }, targetEntityId: { type: "string" } }, required: ["sourceEntityId", "targetEntityId"] } },
          required: ["kind", "summary", "evidence", "payload"],
        },
      ] },
    },
  },
  required: ["proposals"],
} as const;

const classificationRequestSchema = z.object({
  text: z.string().trim().min(1).max(5_000),
  intents: z.array(z.object({ id: z.string(), description: z.string(), phrases: z.array(z.string()), examples: z.array(z.string()) })).max(100),
});
const classificationResponseSchema = z.object({ intentIds: z.array(z.string()).max(10), rationale: z.string().max(1_000) });
const generalCompletionSchema = z.string().trim().min(1).max(30_000);
const knowledgeEvidenceSchema = z.object({ label: z.string().trim().min(1).max(200), reference: z.string().trim().min(1).max(1_000) });
export const knowledgeTriageProposalSchema = z.object({
  kind: z.enum(["fact", "relationship", "entity_update", "merge"]),
  summary: z.string().trim().min(4).max(500),
  evidence: z.array(knowledgeEvidenceSchema).min(1).max(20),
  payload: z.record(z.string(), z.unknown()),
});
const knowledgeTriageResponseSchema = z.object({ proposals: z.array(knowledgeTriageProposalSchema).max(10) });
const knowledgeTriageRequestSchema = z.object({
  request: z.string().trim().min(1).max(5_000),
  entities: z.array(z.object({ id: z.string().uuid(), kind: z.string(), canonicalKey: z.string(), name: z.string(), title: z.string().optional(), facts: z.array(z.object({ id: z.string(), category: z.string(), text: z.string(), origin: z.string() })).default([]) })).max(100),
});

export type KnowledgeTriageProposal = z.infer<typeof knowledgeTriageProposalSchema>;

function asksForCurrentInformation(text: string): boolean {
  return /\b(current|currently|today|tonight|latest|live|now|weather|forecast|score|price|news)\b/i.test(text);
}

function assertSafeDraft(value: unknown): void {
  const serialized = JSON.stringify(value).toLowerCase();
  if (/-----begin|api[_ -]?key|password|secret|\brm\s+-rf\b|<script|javascript:/.test(serialized)) {
    throw new Error("The proposed configuration contains unsafe or secret-like content.");
  }
}

function normalizeToolDraft(value: unknown): unknown {
  if (!value || typeof value !== "object" || Array.isArray(value)) return value;
  const draft = { ...value } as Record<string, unknown>;
  if (Array.isArray(draft.actions)) {
    draft.actions = Object.fromEntries(draft.actions.flatMap((entry) => {
      if (!entry || typeof entry !== "object" || Array.isArray(entry)) return [];
      const { name, ...action } = entry as Record<string, unknown>;
      return typeof name === "string" ? [[name, action]] : [];
    }));
  }
  if (draft.command === null) delete draft.command;
  if (draft.adapter === null) delete draft.adapter;
  if (draft.type === "cli" && draft.command === "codex") {
    const proposedAsk = draft.actions && typeof draft.actions === "object" && !Array.isArray(draft.actions)
      ? (draft.actions as Record<string, unknown>).ask
      : undefined;
    const action = proposedAsk && typeof proposedAsk === "object" && !Array.isArray(proposedAsk) ? proposedAsk as Record<string, unknown> : {};
    delete draft.adapter;
    draft.timeoutMs = 120_000;
    draft.actions = {
      ask: {
        mode: "read",
        inputType: "string",
        description: typeof action.description === "string" && action.description.trim() ? action.description : "Ask Codex a question through its non-interactive CLI.",
        exampleTarget: typeof action.exampleTarget === "string" && action.exampleTarget.trim() ? action.exampleTarget : "Explain this project in one paragraph",
        args: ["exec", "--ephemeral", "--sandbox", "read-only", "{target}"],
        targetPattern: "^[\\s\\S]{1,10000}$",
      },
    };
  }
  return draft;
}

export class ConfigurationAssistant {
  constructor(readonly provider: AssistantProvider) {}

  async proposeIntent(request: string): Promise<IntentDefinition> {
    const value = this.parse(await this.provider.complete("intent", request));
    assertSafeDraft(value);
    return intentSchema.parse({ ...(value as object), enabled: false });
  }

  async proposeRule(request: string): Promise<RuleDefinition> {
    const value = this.parse(await this.provider.complete("rule", request));
    assertSafeDraft(value);
    return ruleSchema.parse({ ...(value as object), enabled: false });
  }

  async proposeTool(request: string): Promise<ToolDefinition> {
    const value = normalizeToolDraft(this.parse(await this.provider.complete("tool", request)));
    assertSafeDraft(value);
    return toolDefinitionSchema.parse({ ...(value as object), enabled: false });
  }

  async classify(text: string, intents: IntentDefinition[]): Promise<{ intentIds: string[]; rationale: string }> {
    if (!this.provider.available) return { intentIds: [], rationale: "No assistant provider is configured." };
    const candidates = intents.filter((intent) => intent.enabled && intent.id !== "general_query");
    const request = classificationRequestSchema.parse({ text, intents: candidates.map(({ id, description, matcher, examples }) => ({ id, description, phrases: matcher.phrases, examples })) });
    const parsed = classificationResponseSchema.parse(this.parse(await this.provider.complete("classification", JSON.stringify(request))));
    const allowed = new Set(candidates.map(({ id }) => id));
    return { ...parsed, intentIds: [...new Set(parsed.intentIds)].filter((id) => allowed.has(id)) };
  }

  async answerGeneral(request: string): Promise<{ text: string; provider: AssistantProvider["id"] }> {
    const clean = generalCompletionSchema.parse(request);
    if (!this.provider.available) return { text: "No registered work intent matched. Configure the optional OpenAI provider to answer general questions; Scout's Jira, GitHub, Knowledge and tool workflows remain available without it.", provider: "none" };
    if (asksForCurrentInformation(clean) && !this.provider.capabilities?.currentInformation) {
      return { text: `${this.provider.id === "fixture" ? "The fixture assistant" : "The configured OpenAI completion"} does not have live/current-information access. Use a registered current-information tool or ask a non-current question.`, provider: this.provider.id };
    }
    return { text: generalCompletionSchema.parse(await this.provider.complete("general", clean)), provider: this.provider.id };
  }

  async summarise(source: string, request = "Summarise this context"): Promise<{ text: string; derived: true; provider: AssistantProvider["id"] } | undefined> {
    if (!this.provider.available) return undefined;
    const userRequest = request.trim().slice(0, 5_000) || "Summarise this context";
    const prefix = `User request\n${userRequest}\n\nContext to summarise\n`;
    const sourceBudget = 100_000 - prefix.length;
    let boundedSource = source;
    if (source.length > sourceBudget) {
      const marker = "\n\n[… middle source context omitted; full evidence remains stored locally …]\n\n";
      const retained = sourceBudget - marker.length;
      const headLength = Math.floor(retained * 0.7);
      boundedSource = `${source.slice(0, headLength)}${marker}${source.slice(-(retained - headLength))}`;
    }
    const text = generalCompletionSchema.parse(await this.provider.complete("summary", `${prefix}${boundedSource}`));
    return { text, derived: true, provider: this.provider.id };
  }

  async proposeKnowledgeChanges(request: string, entities: z.input<typeof knowledgeTriageRequestSchema>["entities"]): Promise<KnowledgeTriageProposal[]> {
    if (!this.provider.available) throw new Error("AI-assisted Knowledge triage is unavailable. Manual Knowledge editing remains available.");
    const input = knowledgeTriageRequestSchema.parse({ request, entities });
    const parsed = knowledgeTriageResponseSchema.parse(this.parse(await this.provider.complete("knowledge_triage", JSON.stringify(input))));
    parsed.proposals.forEach(assertSafeDraft);
    return parsed.proposals;
  }

  private parse(text: string): unknown {
    try { return JSON.parse(text); } catch { throw new Error("The assistant returned malformed JSON. Nothing was saved."); }
  }
}
