import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import express, { type Express } from "express";
import { marked } from "marked";
import nunjucks from "nunjucks";
import sanitizeHtml from "sanitize-html";
import { z } from "zod";
import type { ScoutServices } from "./app.js";
import type { IntegrationStatus } from "./config.js";
import { pickPromptSuggestions, promptSuggestions } from "./suggestions.js";
import { builtInIntents, intentSchema, type IntentDefinition } from "./intents.js";
import { ruleSchema, type RuleDefinition } from "./rules.js";
import { extractSymbols } from "./symbols.js";
import { aliasInputSchema, entityInputSchema, factInputSchema, knowledgeKinds, personIdentityInputSchema, relationshipInputSchema, SAME_PERSON_RELATION } from "./knowledge.js";
import type { EntityDetail, MemoryEntity } from "./memory.js";
import { getMcpSetup, mcpDoctor } from "./mcp-setup.js";
import { mcpToolDefinitions } from "./mcp.js";
import { readFileSync } from "node:fs";
import { toolDefinitionSchema, type ToolDefinition } from "./tool-registry.js";
import { scoutSettingsSchema } from "./settings.js";

const moduleDirectory = dirname(fileURLToPath(import.meta.url));
const projectRoot = resolve(moduleDirectory, "..");
const querySchema = z.object({
  prompt: z.string().trim().min(1).max(10_000),
  sessionId: z.string().uuid().optional().or(z.literal("")),
  parentInteractionId: z.string().uuid().optional().or(z.literal("")),
});

const splitList = (value: unknown) => String(value ?? "").split(/[\n,]/).map((item) => item.trim()).filter(Boolean);
function intentFromBody(body: Record<string, unknown>): unknown {
  if (body.mode === "advanced") return JSON.parse(String(body.raw ?? "{}"));
  return { id: body.id, name: body.name, description: body.description, enabled: body.enabled === "on" || body.enabled === "true", matcher: { phrases: splitList(body.phrases), symbols: splitList(body.symbols) }, requirements: splitList(body.requirements), output: { type: body.outputType, template: body.template || undefined }, examples: splitList(body.examples) };
}
function ruleFromBody(body: Record<string, unknown>): unknown {
  if (body.mode === "advanced") return servicesParseRule(String(body.raw ?? ""));
  return { id: body.id, name: body.name, enabled: body.enabled === "on" || body.enabled === "true", priority: Number(body.priority), scope: body.scope, targets: splitList(body.targets), body: body.body };
}
function toolFromBody(body: Record<string, unknown>): unknown {
  if (body.mode === "advanced") return JSON.parse(String(body.raw ?? "{}"));
  const actionName = String(body.actionName ?? "").trim();
  const actions = actionName ? { [actionName]: { mode: body.actionMode, inputType: body.inputType, args: String(body.actionArgs ?? "").split("\n").map((item) => item.trim()).filter(Boolean), targetPattern: body.targetPattern } } : {};
  return {
    id: body.id, name: body.name, description: body.description, enabled: body.enabled === "on" || body.enabled === "true",
    aliases: splitList(body.aliases), triggers: splitList(body.triggers), type: body.type,
    command: String(body.command ?? "").trim() || undefined, adapter: String(body.adapter ?? "").trim() || undefined,
    timeoutMs: Number(body.timeoutMs), maxOutputBytes: Number(body.maxOutputBytes), allowPrivateNetwork: body.allowPrivateNetwork === "on" || body.allowPrivateNetwork === "true", actions,
  };
}
function servicesParseRule(markdown: string): unknown {
  const match = /^---\n([\s\S]*?)\n---\n?([\s\S]*)$/m.exec(markdown);
  if (!match) throw new Error("Rule must start with YAML frontmatter between --- lines.");
  const values = Object.fromEntries(match[1]!.split("\n").map((line) => { const index = line.indexOf(":"); return [line.slice(0, index).trim(), line.slice(index + 1).trim().replace(/^"|"$/g, "")]; }));
  return { id: values.id, name: values.name, enabled: values.enabled === "true", priority: Number(values.priority), scope: values.scope, targets: splitList(values.targets), body: match[2]!.trim() };
}

function issueMessage(error: unknown): string {
  if (error instanceof z.ZodError) return error.issues.map((issue) => `${issue.path.join(".") || "configuration"}: ${issue.message}`).join(" ");
  return error instanceof Error ? error.message : "The configuration is invalid.";
}

export function renderMarkdown(value: unknown): string {
  const rendered = marked.parse(String(value ?? ""), { async: false, gfm: true });
  return sanitizeHtml(rendered, {
    allowedTags: [...sanitizeHtml.defaults.allowedTags, "img", "input"],
    allowedAttributes: {
      a: ["href", "title", "target", "rel"],
      img: ["src", "alt", "title", "width", "height"],
      input: ["type", "checked", "disabled"],
    },
    allowedSchemes: ["http", "https", "mailto"],
    allowedSchemesByTag: { img: ["http", "https"] },
    transformTags: {
      a: (_tagName, attributes) => ({ tagName: "a", attribs: { ...attributes, target: "_blank", rel: "noopener noreferrer" } }),
      input: (_tagName, attributes) => ({ tagName: "input", attribs: { ...attributes, type: "checkbox", disabled: "" } }),
    },
  });
}

export function formatJiraDescription(value: unknown): string {
  const source = String(value ?? "").replace(/\r\n?/g, "\n").trim();
  if (!source.includes("\n")) return source;
  const lines = source.split("\n").map((line) => line.trim());
  const output: string[] = [];
  const fieldPattern = /^([^:]{2,90}):(?:\s*(.*))?$/;
  const listLead = /\b(?:following|required|mandatory)\b.*\b(?:fields|items|checks)\b/i;
  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index]!;
    if (!line) { output.push(""); continue; }
    const field = fieldPattern.exec(line);
    if (field) {
      const label = field[1]!.trim();
      const content = field[2]?.trim();
      output.push(content ? `**${label}:** ${content}` : `### ${label}`, "");
      continue;
    }
    if (listLead.test(line)) {
      const items: string[] = [];
      let cursor = index + 1;
      while (cursor < lines.length) {
        const candidate = lines[cursor]!;
        if (!candidate || candidate.length > 60 || fieldPattern.test(candidate) || /^[a-z]/.test(candidate) || /[.!?]$/.test(candidate)) break;
        items.push(candidate);
        cursor += 1;
      }
      if (items.length >= 2) {
        output.push(`${line.replace(/:$/, "")}:`, "", ...items.map((item) => `- ${item}`), "");
        index = cursor - 1;
        continue;
      }
    }
    output.push(`${line}  `);
  }
  return output.join("\n").replace(/\n{3,}/g, "\n\n").trim();
}

export function formatBritishDate(value: unknown): string {
  const original = String(value ?? "");
  const date = new Date(original);
  if (!original || Number.isNaN(date.getTime())) return original;
  return new Intl.DateTimeFormat("en-GB", {
    day: "numeric",
    month: "long",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
    timeZone: "Europe/London",
  }).format(date);
}

export function formatFriendlyDate(value: unknown, now: Date | string | number = new Date()): string {
  const original = String(value ?? "");
  const date = new Date(original);
  const reference = new Date(now);
  if (!original || Number.isNaN(date.getTime()) || Number.isNaN(reference.getTime())) return original;

  const parts = (input: Date) => Object.fromEntries(new Intl.DateTimeFormat("en-GB", {
    day: "numeric",
    month: "numeric",
    year: "numeric",
    timeZone: "Europe/London",
  }).formatToParts(input).map(({ type, value: part }) => [type, part]));
  const dayNumber = (input: Date) => {
    const valueParts = parts(input);
    return Date.UTC(Number(valueParts.year), Number(valueParts.month) - 1, Number(valueParts.day)) / 86_400_000;
  };
  const difference = dayNumber(reference) - dayNumber(date);
  const time = new Intl.DateTimeFormat("en-GB", { hour: "2-digit", minute: "2-digit", hourCycle: "h23", timeZone: "Europe/London" }).format(date);
  if (difference === 0) return `Today at ${time}`;
  if (difference === 1) return `Yesterday at ${time}`;
  if (difference > 1 && difference < 7) {
    const weekday = new Intl.DateTimeFormat("en-GB", { weekday: "long", timeZone: "Europe/London" }).format(date);
    return `${weekday} at ${time}`;
  }

  const dateParts = parts(date);
  const sameYear = dateParts.year === parts(reference).year;
  return new Intl.DateTimeFormat("en-GB", {
    day: "numeric",
    month: "long",
    ...(sameYear ? {} : { year: "numeric" as const }),
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
    timeZone: "Europe/London",
  }).format(date).replace(",", " at");
}

export function deriveCanonicalKey(kind: unknown, name: unknown): string {
  const normalizedName = String(name ?? "")
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
  if (!normalizedName) throw new Error("Name must include at least one letter or number.");
  return `${String(kind ?? "").trim()}:${normalizedName}`;
}

function entityInputFromBody(body: Record<string, unknown>, canonicalKey: string) {
  let data: unknown;
  try { data = JSON.parse(String(body.data ?? "{}")); } catch { throw new Error("Structured data must be valid JSON."); }
  return entityInputSchema.parse({ kind: body.kind, canonicalKey, name: body.name, title: String(body.title ?? "").trim() || undefined, data, mcpExposed: body.mcpExposed === "on" || body.mcpExposed === "true" });
}

function personProvider(entity: MemoryEntity): string {
  const data = entity.data && typeof entity.data === "object" ? entity.data as Record<string, unknown> : {};
  if (typeof data.provider === "string" && data.provider.trim()) return data.provider.trim().toLowerCase();
  return entity.canonicalKey.match(/^person:([^:]+):/i)?.[1]?.toLowerCase() ?? "local";
}

function personIdentityView(memory: ScoutServices["memory"], entity: EntityDetail) {
  if (entity.kind !== "person") return { identityLinks: [], identityCandidates: [], connections: entity.relationships };
  const identityRelationships = entity.relationships.filter((relationship) => relationship.relation === SAME_PERSON_RELATION);
  const linkedIds = new Set(identityRelationships.map((relationship) => relationship.entityId));
  const normalize = (value: string) => value.toLowerCase().replace(/[^a-z0-9]+/g, "");
  const currentName = normalize(entity.title || entity.name);
  const identityLinks = identityRelationships.flatMap((relationship) => {
    const linked = memory.getEntity(relationship.entityId);
    return linked ? [{ ...relationship, canonicalKey: linked.canonicalKey, provider: personProvider(linked), title: linked.title }] : [];
  });
  const identityCandidates = memory.listEntities("person").flatMap(({ id }) => {
    if (id === entity.id || linkedIds.has(id)) return [];
    const candidate = memory.getEntity(id);
    if (!candidate) return [];
    return [{
      id: candidate.id,
      name: candidate.name,
      title: candidate.title,
      canonicalKey: candidate.canonicalKey,
      provider: personProvider(candidate),
      suggested: Boolean(currentName && normalize(candidate.title || candidate.name) === currentName),
    }];
  }).sort((left, right) => Number(right.suggested) - Number(left.suggested) || (left.title || left.name).localeCompare(right.title || right.name));
  return {
    identityLinks,
    identityCandidates,
    connections: entity.relationships.filter((relationship) => relationship.relation !== SAME_PERSON_RELATION),
  };
}

export function groupConnections(connections: EntityDetail["relationships"]) {
  const groups = new Map<string, EntityDetail["relationships"]>();
  for (const connection of connections) {
    const items = groups.get(connection.relation) ?? [];
    items.push(connection);
    groups.set(connection.relation, items);
  }
  return [...groups.entries()]
    .map(([relation, items]) => ({ relation, label: relation.replaceAll("_", " "), items }))
    .sort((left, right) => left.label.localeCompare(right.label));
}

const knowledgeCollections = {
  projects: { label: "Projects", kind: "project" },
  tickets: { label: "Tickets", kind: "jira_ticket" },
  people: { label: "People", kind: "person" },
  "pull-requests": { label: "Pull requests", kind: "github_pull_request" },
  repositories: { label: "Repositories", kind: "github_repository" },
  sites: { label: "Sites & environments", kind: "site" },
  tools: { label: "Tools", kind: "tool" },
} as const;
const collectionByKind = Object.fromEntries(Object.entries(knowledgeCollections).map(([slug, value]) => [value.kind, slug]));

async function integrationStatus(services: ScoutServices) {
  const [jira, github] = await Promise.all([services.jira.health(), services.github.health()]);
  return { jira: jira.available, github: github.available, openai: services.config.integrations.openai, mcp: services.config.integrations.mcp };
}

export function createIntegrationStatusCache(services: ScoutServices, ttlMs = 60_000) {
  let cached: IntegrationStatus = services.config.mode === "fixture"
    ? { ...services.config.integrations, jira: true, github: true }
    : { ...services.config.integrations };
  let expiresAt = 0;
  let inFlight: Promise<IntegrationStatus> | undefined;

  const refresh = () => {
    if (Date.now() < expiresAt) return Promise.resolve(cached);
    if (inFlight) return inFlight;
    inFlight = integrationStatus(services)
      .then((status) => {
        cached = status;
        expiresAt = Date.now() + ttlMs;
        return cached;
      })
      .catch(() => {
        expiresAt = Date.now() + Math.min(ttlMs, 5_000);
        return cached;
      })
      .finally(() => { inFlight = undefined; });
    return inFlight;
  };

  return {
    read() {
      void refresh();
      return cached;
    },
    refresh,
  };
}

function canonicalDetails(entity: { kind: string; data: unknown }): Array<{ label: string; value: string; markdown: boolean }> {
  const data = entity.data && typeof entity.data === "object" ? entity.data as Record<string, any> : {};
  const values: Array<[string, unknown]> = entity.kind === "jira_ticket" ? [
    ["Status", data.status], ["Issue type", data.issueType], ["Project", data.project?.name], ["Jira project", data.sourceProject?.name], ["Reporter", data.reporter], ["Assignee", data.assignee], ["Priority", data.priority], ["Comments", data.comments?.length], ["Linked pull requests", data.linkedPullRequests?.length], ["Description", formatJiraDescription(data.description)], ["Updated", formatBritishDate(data.updatedAt)],
  ] : entity.kind === "github_pull_request" ? [
    ["State", data.state], ["Repository", `${data.owner ?? ""}/${data.repository ?? ""}`], ["Author", data.author], ["Branches", `${data.head ?? ""} → ${data.base ?? ""}`], ["Commits", data.commits?.length], ["Changed files", data.files?.length], ["Reviews", data.reviews?.length], ["Review comments", data.reviewComments?.length], ["Conversation comments", data.issueComments?.length], ["Updated", formatBritishDate(data.updatedAt)],
  ] : entity.kind === "github_repository" ? [["Owner", data.owner], ["Repository", data.repository]]
    : entity.kind === "project" ? [["Project ID", data.id], ["Branch alias", data.branchAlias]]
      : entity.kind === "person" ? [["Source identity", data.provider]] : [];
  return values.filter((entry): entry is [string, string | number] => entry[1] !== undefined && entry[1] !== null && entry[1] !== "")
    .map(([label, value]) => ({ label, value: String(value), markdown: entity.kind === "jira_ticket" && label === "Description" }));
}

export function createWebApp(services: ScoutServices): Express {
  const app = express();
  const integrationStatuses = createIntegrationStatusCache(services);
  const landingKnowledgeCollections = () => {
    const counts = services.memory.entityKindCounts();
    return Object.entries(knowledgeCollections).map(([slug, collection]) => ({ ...collection, slug, count: counts[collection.kind] ?? 0 }));
  };

  const views = nunjucks.configure(resolve(projectRoot, "src", "views"), {
    autoescape: true,
    express: app,
    noCache: services.config.mode === "fixture",
  });
  views.addFilter("markdown", (value: unknown) => new nunjucks.runtime.SafeString(renderMarkdown(value)));
  views.addFilter("britishDate", formatBritishDate);
  views.addFilter("friendlyDate", formatFriendlyDate);

  app.disable("x-powered-by");
  app.use(express.urlencoded({ extended: false, limit: "32kb" }));
  app.use(express.json({ limit: "32kb" }));
  app.use("/assets", express.static(resolve(projectRoot, "assets"), { fallthrough: false }));
  app.use("/static", express.static(resolve(projectRoot, "src", "public"), { fallthrough: false }));
  app.use((_request, response, next) => {
    response.locals.appSettings = services.settings.get();
    response.locals.integrations = integrationStatuses.read();
    next();
  });

  app.get("/status/integrations", async (_request, response) => response.json(await integrationStatuses.refresh()));

  app.get("/health", (_request, response) => {
    response.json({ ok: true, mode: services.config.mode });
  });

  app.get("/mcp", (_request, response) => {
    response.render("mcp.njk", {
      setup: getMcpSetup(services.config.paths.root),
      doctor: mcpDoctor(services),
      toolCount: mcpToolDefinitions.length,
      writeToolCount: mcpToolDefinitions.filter(({ readOnly }) => !readOnly).length,
    });
  });

  app.get("/mcp/doctor", (_request, response) => response.json(mcpDoctor(services)));
  app.get("/docs/mcp", (_request, response) => response.type("text/markdown").send(readFileSync(resolve(projectRoot, "docs", "MCP.md"), "utf8")));

  app.get("/history", (_request, response) => {
    response.render("history.njk", { sessions: services.memory.listSessions() });
  });

  app.get("/history/:sessionId", (request, response, next) => {
    const parsed = z.string().uuid().safeParse(request.params.sessionId);
    if (!parsed.success) { next(); return; }
    const interactions = services.memory.getSessionInteractions(parsed.data);
    const session = services.memory.listSessions().find(({ id }) => id === parsed.data);
    if (!session || !interactions.length) { next(); return; }
    const byId = new Map(interactions.map((interaction) => [interaction.id, interaction]));
    const rows = interactions.map((interaction) => {
      let depth = 0;
      let parent = interaction.parentInteractionId ? byId.get(interaction.parentInteractionId) : undefined;
      while (parent && depth < 20) { depth += 1; parent = parent.parentInteractionId ? byId.get(parent.parentInteractionId) : undefined; }
      const result = interaction.result && typeof interaction.result === "object" ? interaction.result as Record<string, any> : {};
      const plan = interaction.plan && typeof interaction.plan === "object" ? interaction.plan as Record<string, any> : {};
      return { ...interaction, depth, outputTitle: String(result.outputTitle ?? "Result"), output: String(result.output ?? result.summary ?? "No stored output."), intentIds: Array.isArray(plan.operations) ? plan.operations.map((item: any) => String(item.id)) : [] };
    });
    response.render("history-detail.njk", { session, interactions: rows });
  });

  app.get("/history/:sessionId/:interactionId", (request, response, next) => {
    const sessionId = z.string().uuid().safeParse(request.params.sessionId);
    const interactionId = z.string().uuid().safeParse(request.params.interactionId);
    const interaction = interactionId.success ? services.memory.getInteraction(interactionId.data) : undefined;
    if (!sessionId.success || !interaction || interaction.sessionId !== sessionId.data) { next(); return; }
    const branch = services.memory.getInteractionBranch(interaction.id);
    response.render("history-interaction.njk", { interaction, branch, result: interaction.result as Record<string, any>, planJson: JSON.stringify(interaction.plan, null, 2), contextJson: JSON.stringify(interaction.context, null, 2) });
  });

  app.get("/settings", (request, response) => {
    const data = services.memory.exportData();
    response.render("settings.njk", {
      settings: services.settings.get(),
      assistant: services.assistant.provider,
      mode: services.config.mode,
      databasePath: services.config.paths.database,
      diagnostics: { entities: data.entities?.length ?? 0, sources: data.source_snapshots?.length ?? 0, sessions: data.sessions?.length ?? 0, interactions: data.interactions?.length ?? 0 },
      saved: request.query.saved === "1",
    });
  });

  app.post("/settings", (request, response) => {
    try {
      services.settings.save(scoutSettingsSchema.parse({
        resultDensity: request.body.resultDensity,
        jiraFreshnessMinutes: Number(request.body.jiraFreshnessMinutes),
        githubFreshnessMinutes: Number(request.body.githubFreshnessMinutes),
        contextSummaryCharacterLimit: Number(request.body.contextSummaryCharacterLimit),
        showDevelopmentDiagnostics: request.body.showDevelopmentDiagnostics === "on",
      }));
      response.redirect("/settings?saved=1");
    } catch (error) { response.status(422).send(issueMessage(error)); }
  });

  app.get("/settings/export", (_request, response) => {
    response.attachment(`scout-export-${new Date().toISOString().slice(0, 10)}.json`).json({ exportedAt: new Date().toISOString(), version: 1, data: services.memory.exportData() });
  });

  app.get("/settings/backup", async (_request, response) => {
    const filename = join(services.config.paths.cache, `scout-backup-${new Date().toISOString().replace(/[:.]/g, "-")}.sqlite`);
    await services.database.backup(filename);
    response.download(filename, "scout-backup.sqlite");
  });

  app.get("/", (_request, response) => {
    response.render("landing.njk", {
      mode: services.config.mode,
      suggestions: pickPromptSuggestions(),
      suggestionCatalogJson: JSON.stringify(promptSuggestions).replace(/</g, "\\u003c"),
      counts: services.memory.counts(),
      collections: landingKnowledgeCollections(),
    });
  });

  app.post("/query", async (request, response) => {
    const parsed = querySchema.safeParse(request.body);
    if (!parsed.success) {
      response.status(400).render("landing.njk", {
        mode: services.config.mode,
        suggestions: pickPromptSuggestions(),
        suggestionCatalogJson: JSON.stringify(promptSuggestions).replace(/</g, "\\u003c"),
        counts: services.memory.counts(),
        collections: landingKnowledgeCollections(),
        error: "Enter a request before running Scout.",
      });
      return;
    }

    try {
      const result = await services.query.run(parsed.data.prompt, parsed.data.sessionId || undefined, parsed.data.parentInteractionId || undefined);
      response.render("result.njk", { result });
    } catch (error) {
      response.status(422).render("landing.njk", {
        mode: services.config.mode,
        suggestions: pickPromptSuggestions(),
        suggestionCatalogJson: JSON.stringify(promptSuggestions).replace(/</g, "\\u003c"),
        counts: services.memory.counts(),
        collections: landingKnowledgeCollections(),
        prompt: parsed.data.prompt,
        error: error instanceof Error ? error.message : "Scout could not resolve that request.",
      });
    }
  });

  app.get("/knowledge", (request, response) => {
    const query = typeof request.query.q === "string" ? request.query.q.trim().slice(0, 1_000) : "";
    const counts = services.memory.entityKindCounts();
    const results = query ? services.memory.searchKnowledgeEntities(query, undefined, 50) : [];
    response.render("knowledge-home.njk", {
      query,
      results,
      collections: Object.entries(knowledgeCollections).map(([slug, collection]) => ({ ...collection, slug, count: counts[collection.kind] ?? 0 })),
      collectionByKind,
      assistant: services.assistant.provider,
      proposals: services.memory.listProposals("pending"),
      changes: services.memory.listKnowledgeChanges(12),
      triaged: request.query.triaged,
    });
  });

  app.post("/knowledge/triage", async (request, response) => {
    try {
      const entities = services.memory.listEntities().slice(0, 100).flatMap(({ id }) => {
        const entity = services.memory.getEntityDetail(id);
        if (!entity) return [];
        return [{ id: entity.id, kind: entity.kind, canonicalKey: entity.canonicalKey, name: entity.name, ...(typeof entity.title === "string" ? { title: entity.title } : {}), facts: entity.facts.filter(({ origin }) => origin !== "source").slice(0, 50) }];
      });
      const proposals = await services.assistant.proposeKnowledgeChanges(String(request.body.request ?? "Review the selected durable Knowledge for duplicates, conflicts and useful normalization."), entities);
      services.knowledge.createAiProposals(proposals);
      response.redirect(`/knowledge?triaged=${proposals.length}`);
    } catch (error) { response.status(422).send(issueMessage(error)); }
  });

  const editorCollection = (kind: string) => {
    const slug = collectionByKind[kind] ?? "projects";
    return { ...knowledgeCollections[slug as keyof typeof knowledgeCollections], slug };
  };
  const renderKnowledgeEditor = (response: express.Response, entity: any, options: { error?: string } = {}) => response.render("knowledge-editor.njk", {
    entity,
    collection: editorCollection(entity.kind),
    kinds: knowledgeKinds,
    dataJson: JSON.stringify(entity.data ?? {}, null, 2),
    allEntities: services.memory.listEntities(),
    ...(entity.id && entity.kind === "person" ? personIdentityView(services.memory, entity) : {}),
    ...options,
  });

  app.get("/knowledge/new", (request, response) => {
    const kind = knowledgeKinds.includes(request.query.kind as typeof knowledgeKinds[number]) ? request.query.kind as typeof knowledgeKinds[number] : "project";
    renderKnowledgeEditor(response, { kind, canonicalKey: `${kind}:`, name: "", title: "", data: {}, aliases: [], facts: [], relationships: [], sources: [], interactions: [] });
  });

  app.post("/knowledge/entities/save", (request, response) => {
    try {
      const id = z.string().uuid().safeParse(request.body.id);
      const existing = id.success ? services.memory.getEntity(id.data) : undefined;
      const canonicalKey = existing?.canonicalKey ?? deriveCanonicalKey(request.body.kind, request.body.name);
      const input = entityInputFromBody(request.body, canonicalKey);
      const entity = id.success ? services.memory.updateEntity(id.data, input) : services.memory.createEntity(input);
      services.memory.saveAlias(entity.id, entity.name);
      response.redirect(`/knowledge/${collectionByKind[entity.kind]}/${entity.id}`);
    } catch (error) {
      response.status(422);
      let entity: any = { id: request.body.id, kind: request.body.kind || "project", canonicalKey: request.body.canonicalKey, name: request.body.name, title: request.body.title, data: {}, aliases: [], facts: [], relationships: [], sources: [], interactions: [] };
      const id = z.string().uuid().safeParse(request.body.id);
      if (id.success) entity = services.memory.getEntityDetail(id.data) ?? entity;
      renderKnowledgeEditor(response, entity, { error: issueMessage(error) });
    }
  });

  app.post("/knowledge/entities/:id/delete", (request, response) => {
    const entity = services.memory.getEntity(request.params.id);
    if (!entity) { response.status(404).send("Knowledge record not found."); return; }
    services.memory.deleteEntity(entity.id);
    response.redirect(`/knowledge/${collectionByKind[entity.kind] ?? "projects"}`);
  });

  app.post("/knowledge/entities/:id/aliases/save", (request, response) => {
    try { const input = aliasInputSchema.parse({ ...request.body, mcpExposed: request.body.mcpExposed === "on" || request.body.mcpExposed === "true" }); services.memory.saveAlias(request.params.id, input.alias, z.string().uuid().safeParse(request.body.aliasId).success ? request.body.aliasId : undefined, input.mcpExposed); response.redirect(`${request.get("referer") ?? `/knowledge/entity/${request.params.id}`}#aliases`); }
    catch (error) { response.status(422).send(issueMessage(error)); }
  });
  app.post("/knowledge/entities/:id/aliases/:aliasId/delete", (request, response) => { try { services.memory.deleteAlias(request.params.id, request.params.aliasId); response.redirect(`${request.get("referer") ?? `/knowledge/entity/${request.params.id}`}#aliases`); } catch (error) { response.status(422).send(issueMessage(error)); } });

  app.post("/knowledge/entities/:id/facts/save", (request, response) => {
    try { const input = factInputSchema.parse({ ...request.body, mcpExposed: request.body.mcpExposed === "on" || request.body.mcpExposed === "true" }); services.memory.saveFact(request.params.id, input, z.string().uuid().safeParse(request.body.factId).success ? request.body.factId : undefined); response.redirect(`${request.get("referer") ?? `/knowledge/entity/${request.params.id}`}#facts`); }
    catch (error) { response.status(422).send(issueMessage(error)); }
  });
  app.post("/knowledge/entities/:id/facts/:factId/delete", (request, response) => { try { services.memory.deleteFact(request.params.id, request.params.factId); response.redirect(`${request.get("referer") ?? `/knowledge/entity/${request.params.id}`}#facts`); } catch (error) { response.status(422).send(issueMessage(error)); } });

  app.post("/knowledge/entities/:id/relationships/save", (request, response) => {
    try { const input = relationshipInputSchema.parse({ ...request.body, mcpExposed: request.body.mcpExposed === "on" || request.body.mcpExposed === "true" }); services.memory.saveRelationship(request.params.id, input, z.string().uuid().safeParse(request.body.relationshipId).success ? request.body.relationshipId : undefined); response.redirect(`${request.get("referer") ?? `/knowledge/entity/${request.params.id}`}#connections`); }
    catch (error) { response.status(422).send(issueMessage(error)); }
  });
  app.post("/knowledge/people/:id/identities/link", (request, response) => {
    try {
      const input = personIdentityInputSchema.parse({ ...request.body, mcpExposed: request.body.mcpExposed === "on" || request.body.mcpExposed === "true" });
      services.knowledge.linkPersonIdentities(request.params.id, input.toEntityId, input.mcpExposed);
      response.redirect(`/knowledge/people/${request.params.id}/edit#identities`);
    } catch (error) { response.status(422).send(issueMessage(error)); }
  });
  app.post("/knowledge/people/:id/identities/:relationshipId/delete", (request, response) => {
    try {
      services.knowledge.unlinkPersonIdentities(request.params.id, request.params.relationshipId);
      response.redirect(`/knowledge/people/${request.params.id}/edit#identities`);
    } catch (error) { response.status(422).send(issueMessage(error)); }
  });
  app.post("/knowledge/relationships/:relationshipId/delete", (request, response) => { try { services.memory.deleteRelationship(request.params.relationshipId); const returnId = z.string().uuid().safeParse(request.body.returnEntityId); response.redirect(returnId.success ? `/knowledge/entity/${returnId.data}` : "/knowledge"); } catch (error) { response.status(422).send(issueMessage(error)); } });

  app.post("/knowledge/proposals/:id/accept", (request, response) => {
    try { const entity = services.knowledge.acceptProposal(request.params.id); response.redirect(`/knowledge/${collectionByKind[entity.kind]}/${entity.id}`); }
    catch (error) { response.status(422).send(issueMessage(error)); }
  });
  app.post("/knowledge/proposals/:id/reject", (request, response) => { try { services.knowledge.rejectProposal(request.params.id); response.redirect("/"); } catch (error) { response.status(422).send(issueMessage(error)); } });

  const renderIntentEditor = (response: express.Response, intent: IntentDefinition, options: { error?: string; saved?: boolean } = {}) => response.render("intent-editor.njk", { intent, raw: JSON.stringify(intent, null, 2), assistant: services.assistant.provider, ...options });
  app.get("/intents", (_request, response) => response.render("management-list.njk", { kind: "intent", title: "Intents", description: "Schema-backed routing primitives. Built-in edits are saved as local overrides.", records: services.intents.list() }));
  app.get("/intents/new", (_request, response) => renderIntentEditor(response, { id: "new_intent", name: "New intent", description: "Describe what this intent resolves.", enabled: false, matcher: { phrases: ["match this phrase"], symbols: [] }, requirements: [], output: { type: "template", template: "Configured response\n{{request}}" }, examples: ["Match this phrase for my request"] }));
  app.get("/intents/:id", (request, response, next) => { const intent = services.intents.get(request.params.id); if (!intent) { next(); return; } renderIntentEditor(response, intent, { saved: request.query.saved === "1" }); });
  app.post("/intents/validate", (request, response) => { try { const parsed = intentSchema.parse(intentFromBody(request.body)); response.json({ ok: true, message: "Intent is valid and safe to preview.", value: parsed }); } catch (error) { response.status(422).json({ ok: false, message: issueMessage(error) }); } });
  app.post("/intents/test", (request, response) => { try { const input = intentFromBody(request.body); const example = String(request.body.testText ?? ""); response.json({ ok: true, ...services.intents.test(input, example, extractSymbols(example, services.memory.listAliases())) }); } catch (error) { response.status(422).json({ ok: false, message: issueMessage(error) }); } });
  app.post("/intents/save", (request, response) => { try { const intent = services.intents.save(intentFromBody(request.body), request.body.source === "assisted" ? "assisted" : "manual"); response.redirect(`/intents/${intent.id}?saved=1`); } catch (error) { let draft: IntentDefinition = builtInIntents[0]!; try { draft = intentSchema.parse(intentFromBody(request.body)); } catch {} response.status(422); renderIntentEditor(response, draft, { error: issueMessage(error) }); } });
  app.post("/intents/:id/toggle", (request, response) => { services.intents.setEnabled(request.params.id, request.body.enabled === "true"); response.redirect("/intents"); });
  app.post("/intents/:id/delete", (request, response) => { services.intents.remove(request.params.id); response.redirect("/intents"); });
  app.post("/assistant/intents", async (request, response) => { try { const draft = await services.assistant.proposeIntent(String(request.body.request ?? "")); response.json({ ok: true, draft, raw: JSON.stringify(draft, null, 2), message: "Draft created. Review, validate and test it before saving." }); } catch (error) { response.status(422).json({ ok: false, message: issueMessage(error) }); } });

  const blankRule: RuleDefinition = { id: "new-rule", name: "New rule", enabled: false, priority: 0, scope: "global", targets: [], body: "Describe the constraint Scout should inject." };
  const renderRuleEditor = (response: express.Response, rule: RuleDefinition, options: { error?: string; saved?: boolean } = {}) => response.render("rule-editor.njk", { rule, raw: services.rules.toMarkdown(rule), assistant: services.assistant.provider, ...options });
  app.get("/rules", (_request, response) => response.render("management-list.njk", { kind: "rule", title: "Rules", description: "Markdown constraints matched by scope and injected in priority order.", records: services.rules.list() }));
  app.get("/rules/new", (_request, response) => renderRuleEditor(response, blankRule));
  app.get("/rules/:id", (request, response, next) => { const rule = services.rules.get(request.params.id); if (!rule) { next(); return; } renderRuleEditor(response, rule, { saved: request.query.saved === "1" }); });
  app.post("/rules/validate", (request, response) => { try { const parsed = ruleSchema.parse(ruleFromBody(request.body)); response.json({ ok: true, message: "Rule is valid and safe to preview.", value: parsed }); } catch (error) { response.status(422).json({ ok: false, message: issueMessage(error) }); } });
  app.post("/rules/test", (request, response) => { try { const context = { intents: splitList(request.body.testIntents), projects: splitList(request.body.testProjects), repositories: splitList(request.body.testRepositories), people: splitList(request.body.testPeople), tools: splitList(request.body.testTools) }; response.json({ ok: true, ...services.rules.preview(ruleFromBody(request.body), context) }); } catch (error) { response.status(422).json({ ok: false, message: issueMessage(error) }); } });
  app.post("/rules/save", (request, response) => { try { const rule = services.rules.save(ruleFromBody(request.body)); response.redirect(`/rules/${rule.id}?saved=1`); } catch (error) { response.status(422); renderRuleEditor(response, blankRule, { error: issueMessage(error) }); } });
  app.post("/rules/:id/toggle", (request, response) => { services.rules.setEnabled(request.params.id, request.body.enabled === "true"); response.redirect("/rules"); });
  app.post("/rules/:id/delete", (request, response) => { services.rules.remove(request.params.id); response.redirect("/rules"); });
  app.post("/assistant/rules", async (request, response) => { try { const draft = await services.assistant.proposeRule(String(request.body.request ?? "")); response.json({ ok: true, draft, raw: services.rules.toMarkdown(draft), message: "Draft created. Review, validate and test it before saving." }); } catch (error) { response.status(422).json({ ok: false, message: issueMessage(error) }); } });

  const blankTool: ToolDefinition = { id: "new_tool", name: "New tool", description: "Describe the safe capability this tool provides.", enabled: false, aliases: [], triggers: [], type: "adapter", adapter: "requires_implementation", timeoutMs: 10_000, maxOutputBytes: 262_144, allowPrivateNetwork: false, actions: { inspect: { mode: "read", inputType: "string", args: ["inspect", "{target}"], targetPattern: "^[a-zA-Z0-9._-]+$" } } };
  const renderToolEditor = (response: express.Response, tool: ToolDefinition & Partial<{ source: string; supported: boolean; tested: boolean; testedAt: string }>, options: { error?: string; saved?: boolean } = {}) => { const actionNames = Object.keys(tool.actions); const primaryActionName = actionNames[0] ?? "inspect"; const primaryAction = tool.actions[primaryActionName]; response.render("tool-editor.njk", { tool, raw: JSON.stringify(toolDefinitionSchema.parse(tool), null, 2), actionNames, primaryActionName, primaryAction, exampleTarget: primaryAction?.exampleTarget ?? (tool.adapter === "webpage" ? "https://example.com" : tool.adapter === "git" ? projectRoot : "atlas-demo"), assistant: services.assistant.provider, ...options }); };
  app.get("/tools", (_request, response) => response.render("tool-list.njk", { tools: services.toolRegistry.list() }));
  app.get("/tools/new", (_request, response) => renderToolEditor(response, blankTool));
  app.get("/tools/:id", (request, response, next) => { const tool = services.toolRegistry.get(request.params.id); if (!tool) { next(); return; } renderToolEditor(response, tool, { saved: request.query.saved === "1" }); });
  app.post("/tools/validate", (request, response) => { try { const parsed = toolDefinitionSchema.parse(toolFromBody(request.body)); response.json({ ok: true, message: "Tool definition is valid. Save and mock-test it before enabling.", value: parsed }); } catch (error) { response.status(422).json({ ok: false, message: issueMessage(error) }); } });
  app.post("/tools/test", (request, response) => { try { const id = String(request.body.id ?? ""); const action = String(request.body.testAction ?? request.body.action ?? ""); const target = String(request.body.testTarget ?? request.body.target ?? ""); const result = services.toolRegistry.get(id) ? services.toolRegistry.testSaved(id, action, target) : services.toolRegistry.test(toolFromBody(request.body), action, target); response.status(result.passed ? 200 : 422).json({ ok: result.passed, ...result, message: `${result.message}${result.action ? `\n\n${result.action.command} ${result.action.args.join(" ")}\nshell: false · ${result.action.mode}` : ""}` }); } catch (error) { response.status(422).json({ ok: false, message: issueMessage(error) }); } });
  app.post("/tools/save", (request, response) => { try { const tool = services.toolRegistry.save(toolFromBody(request.body)); response.redirect(`/tools/${tool.id}?saved=1`); } catch (error) { response.status(422); let draft = blankTool; try { draft = toolDefinitionSchema.parse(toolFromBody(request.body)); } catch {} renderToolEditor(response, draft, { error: issueMessage(error) }); } });
  app.post("/tools/:id/toggle", (request, response) => { try { services.toolRegistry.setEnabled(request.params.id, request.body.enabled === "true"); response.redirect("/tools"); } catch (error) { const tool = services.toolRegistry.get(request.params.id); if (!tool) { response.status(404).send("Tool not found."); return; } response.status(422); renderToolEditor(response, tool, { error: issueMessage(error) }); } });
  app.post("/tools/:id/delete", (request, response) => { try { services.toolRegistry.remove(request.params.id); response.redirect("/tools"); } catch (error) { response.status(422).send(issueMessage(error)); } });
  app.post("/assistant/tools", async (request, response) => { try { const draft = await services.assistant.proposeTool(String(request.body.request ?? "")); response.json({ ok: true, draft, raw: JSON.stringify(draft, null, 2), message: "Disabled tool draft created. Review, validate, save and mock-test it before enabling." }); } catch (error) { response.status(422).json({ ok: false, message: issueMessage(error) }); } });

  app.get("/knowledge/entity/:id", (request, response) => {
    const parsed = z.string().uuid().safeParse(request.params.id);
    const entity = parsed.success ? services.memory.getEntity(parsed.data) : undefined;
    const collection = entity ? collectionByKind[entity.kind] : undefined;
    if (entity && collection) { response.redirect(`/knowledge/${collection}/${entity.id}`); return; }
    response.status(404).render("placeholder.njk", { page: { title: "Knowledge not found", description: "That local knowledge record does not exist.", detail: "Return to Knowledge and search again." } });
  });

  app.get("/knowledge/:collection", (request, response, next) => {
    const collection = knowledgeCollections[request.params.collection as keyof typeof knowledgeCollections];
    if (!collection) { next(); return; }
    const query = typeof request.query.q === "string" ? request.query.q.trim().slice(0, 1_000) : "";
    const allEntities = services.memory.listEntities(collection.kind);
    const entities = query ? services.memory.searchKnowledgeEntities(query, collection.kind, 100) : allEntities;
    response.render("knowledge-collection.njk", { collection: { ...collection, slug: request.params.collection }, entities, totalCount: allEntities.length, query });
  });

  app.get("/knowledge/:collection/:id", (request, response, next) => {
    const collection = knowledgeCollections[request.params.collection as keyof typeof knowledgeCollections];
    if (!collection) { next(); return; }
    const parsed = z.string().uuid().safeParse(request.params.id);
    const entity = parsed.success ? services.memory.getEntityDetail(parsed.data) : undefined;
    if (entity && entity.kind !== collection.kind) { response.redirect(`/knowledge/${collectionByKind[entity.kind] ?? request.params.collection}/${entity.id}`); return; }
    if (!entity) {
      response.status(404).render("placeholder.njk", {
        page: { title: "Knowledge not found", description: "That local knowledge record does not exist.", detail: "Return to a new prompt and search again." },
      });
      return;
    }
    const viaId = z.string().uuid().safeParse(request.query.via).success ? String(request.query.via) : undefined;
    const via = viaId ? services.memory.getEntity(viaId) : undefined;
    const feedbackCategories = new Set(["jira_comment", "review", "review_comment", "issue_comment"]);
    const feedbackFacts = entity.facts.filter((fact) => feedbackCategories.has(fact.category));
    const knowledgeFacts = entity.facts.filter((fact) => !feedbackCategories.has(fact.category)).map((fact) => entity.kind === "jira_ticket" && fact.category === "description" ? { ...fact, text: formatJiraDescription(fact.text) } : fact);
    const hasDescriptionFact = knowledgeFacts.some(({ category }) => category === "description");
    const identityView = personIdentityView(services.memory, entity);
    response.render("knowledge-detail.njk", { entity, ...identityView, connectionGroups: groupConnections(identityView.connections), details: canonicalDetails(entity), feedbackFacts, knowledgeFacts, hasDescriptionFact, collection: { ...collection, slug: request.params.collection }, via, viaCollection: via ? { slug: collectionByKind[via.kind], label: knowledgeCollections[collectionByKind[via.kind] as keyof typeof knowledgeCollections]?.label } : undefined, collectionByKind });
  });

  app.get("/knowledge/:collection/:id/edit", (request, response, next) => {
    const collection = knowledgeCollections[request.params.collection as keyof typeof knowledgeCollections];
    if (!collection) { next(); return; }
    const parsed = z.string().uuid().safeParse(request.params.id);
    const entity = parsed.success ? services.memory.getEntityDetail(parsed.data) : undefined;
    if (!entity) { next(); return; }
    renderKnowledgeEditor(response, entity);
  });

  app.use((_request, response) => {
    response.status(404).render("placeholder.njk", {
      page: {
        title: "Not found",
        description: "Scout could not find that local page.",
        detail: "Return to a new prompt to continue.",
      },
    });
  });

  return app;
}
