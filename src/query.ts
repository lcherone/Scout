import type { GitHubClient, JiraClient } from "./integrations.js";
import type { JiraIssue, PullRequestFixture, ToolFixtureResult } from "./fixtures.js";
import { fixtureProject } from "./fixtures.js";
import { MemoryStore, type InteractionHit, type KnowledgeHit, type MemoryEntity } from "./memory.js";
import { planIntents } from "./planner.js";
import { compileCombinedOutput } from "./prompts.js";
import { extractSymbols, type WorkSymbol } from "./symbols.js";
import { builtInIntents, type IntentDefinition, type IntentService } from "./intents.js";
import type { RuleService, RuleRecord } from "./rules.js";
import type { UsageStore } from "./usage.js";
import type { ProjectService } from "./projects.js";
import type { KnowledgeService } from "./knowledge.js";
import type { KnowledgeProposal } from "./memory.js";
import type { ToolRecord } from "./tool-registry.js";
import type { ConfigurationAssistant } from "./assistant.js";
import type { SettingsService } from "./settings.js";

interface ToolExecutionBoundary {
  readonly mode: "fixture" | "live";
  run(tool: string, action: string, target: string, approved?: boolean): Promise<ToolFixtureResult | null>;
  list?(): ToolRecord[];
  resolveRequest?(id: string, text: string, fallbackTarget: string): { action: string; target: string };
}

export interface QueryResult {
  prompt: string;
  sessionId: string;
  interactionId: string;
  parentInteractionId?: string;
  conversation: Array<{ id: string; question: string; current: boolean }>;
  symbols: WorkSymbol[];
  plan: ReturnType<typeof planIntents>["operations"];
  requirements: string[];
  entities: Array<{ kind: string; name: string; detail: string }>;
  outputTitle: string;
  output: string;
  knowledge: KnowledgeHit[];
  history: Array<InteractionHit & { url: string }>;
  rules: Array<Pick<RuleRecord, "id" | "name" | "priority" | "scope" | "body">>;
  trace: Array<{ label: string; value: string }>;
  memory: string;
  memoryAvailable: number;
  memoryResolved: number;
  memoryUpdates: number;
  sources: Array<{ provider: string; status: "fresh" | "fixture" | "cached" | "error"; message: string; fetchedAt?: string }>;
  executionMode: "fixture" | "live";
  routingMode: "deterministic" | "assisted" | "hybrid";
  knowledgeProposal?: Pick<KnowledgeProposal, "id" | "kind" | "summary">;
}

export class QueryService {
  constructor(
    private readonly memory: MemoryStore,
    private readonly jira: JiraClient,
    private readonly github: GitHubClient,
    private readonly tools: ToolExecutionBoundary,
    private readonly intents?: IntentService,
    private readonly ruleService?: RuleService,
    private readonly usage?: UsageStore,
    private readonly projects?: ProjectService,
    private readonly knowledgeService?: KnowledgeService,
    private readonly assistant?: ConfigurationAssistant,
    private readonly settings?: SettingsService,
    private readonly baseUrl = "http://127.0.0.1:3721",
  ) {}

  async run(text: string, requestedSessionId?: string, parentInteractionId?: string): Promise<QueryResult> {
    const parent = parentInteractionId ? this.memory.getInteraction(parentInteractionId) : undefined;
    if (parentInteractionId && !parent) throw new Error("The follow-up context could not be found.");
    if (parent && requestedSessionId && parent.sessionId !== requestedSessionId) throw new Error("The follow-up does not belong to this session.");
    const ancestors = parent ? this.memory.getInteractionBranch(parent.id) : [];
    const currentSymbols = extractSymbols(text, this.memory.listAliases(), this.tools.list?.() ?? []);
    const inheritedSymbols = ancestors.flatMap((interaction) => {
      const context = interaction.context as { symbols?: WorkSymbol[] } | undefined;
      return Array.isArray(context?.symbols) ? context.symbols : [];
    });
    const symbols = this.mergeSymbols(currentSymbols, inheritedSymbols);
    const sessionId = this.memory.ensureSession(parent?.sessionId ?? requestedSessionId, ancestors[0]?.question ?? text);
    const interactionId = randomUUID();
    const configuredIntents = this.intents?.list() ?? builtInIntents;
    let plan = planIntents(text, symbols, configuredIntents);
    let assistantProvider: "none" | "fixture" | "openai" = "none";
    let assistantUse = "";
    let issue: JiraIssue | undefined;
    const pullRequests: PullRequestFixture[] = [];
    const toolResults: ToolFixtureResult[] = [];
    const sources: QueryResult["sources"] = [];
    let knowledgeProposal = this.knowledgeService?.proposeFromText(text);
    const knowledgeUpdateIntent = configuredIntents.find(({ id }) => id === "knowledge_update");
    if (knowledgeProposal && knowledgeUpdateIntent?.enabled === false) knowledgeProposal = undefined;
    if (knowledgeProposal) {
      plan = {
        operations: [{
          id: "knowledge_update",
          confidence: 1,
          reason: "explicit statement matched a known Knowledge update pattern",
          description: knowledgeUpdateIntent?.description ?? "Prepare a confirmation-gated Knowledge update.",
          requirements: ["memory.proposal", "user.confirmation"],
          dependsOn: [],
        }],
        requirements: ["memory.proposal", "user.confirmation"],
      };
    }

    const unresolved = plan.operations.some(({ id }) => id === "general_query") ? "" : this.unresolvedFragment(text, plan.operations.map(({ id }) => id), configuredIntents);
    if (unresolved && this.assistant?.provider.available) {
      const classified = await this.assistant.classify(unresolved, configuredIntents);
      assistantProvider = this.assistant.provider.id;
      assistantUse = "classified unresolved request text";
      const existing = new Set(plan.operations.map(({ id }) => id));
      for (const id of classified.intentIds) {
        const intent = configuredIntents.find((candidate) => candidate.id === id && candidate.enabled);
        if (!intent || existing.has(id) || id === "general_query") continue;
        plan.operations.push({ id, confidence: 0.75, reason: `assistant classified unresolved fragment: ${classified.rationale}`, description: intent.description, requirements: intent.requirements, dependsOn: [] });
        existing.add(id);
      }
      plan.requirements = [...new Set(plan.operations.flatMap(({ requirements }) => requirements))];
    }

    const fetchPullRequest = async (owner: string, repository: string, number: number) => {
      const identity = `${owner.toLowerCase()}/${repository.toLowerCase()}#${number}`;
      const existing = pullRequests.find((pullRequest) => `${pullRequest.owner.toLowerCase()}/${pullRequest.repository.toLowerCase()}#${pullRequest.number}` === identity);
      if (existing) return existing;
      try {
        const pullRequest = await this.github.getPullRequest(owner, repository, number) ?? undefined;
        sources.push(pullRequest
          ? { provider: "GitHub", status: this.github.mode === "live" ? "fresh" : "fixture", message: `${owner}/${repository}#${number} · description, files, commits, reviews and comments`, fetchedAt: new Date().toISOString() }
          : { provider: "GitHub", status: "error", message: `${owner}/${repository}#${number} was not found.` });
        if (pullRequest) pullRequests.push(pullRequest);
        return pullRequest;
      } catch (error) {
        sources.push({ provider: "GitHub", status: "error", message: error instanceof Error ? `${owner}/${repository}#${number}: ${error.message}` : "GitHub request failed." });
        return undefined;
      }
    };

    const pullSymbol = symbols.find((symbol): symbol is Extract<WorkSymbol, { type: "github_pull_request" }> => symbol.type === "github_pull_request");
    if (pullSymbol) {
      const pullRequest = await fetchPullRequest(pullSymbol.owner, pullSymbol.repository, pullSymbol.number);
      const linkedKey = pullRequest?.linkedTickets[0];
      if (linkedKey && !symbols.some((symbol) => symbol.type === "jira_ticket" && symbol.key === linkedKey)) {
        symbols.push({ type: "jira_ticket", key: linkedKey, matchedBy: "github_linked_ticket" });
        plan = planIntents(text, symbols, configuredIntents);
      }
    }

    const ticketSymbol = symbols.find((symbol): symbol is Extract<WorkSymbol, { type: "jira_ticket" }> => symbol.type === "jira_ticket");
    if (ticketSymbol) {
      const localDetailsOnly = plan.operations.every(({ id }) => id === "ticket_details");
      const remembered = localDetailsOnly ? this.memory.getFreshSource<JiraIssue>("jira", "issue", ticketSymbol.key, this.settings?.get().jiraFreshnessMinutes ?? 0) : undefined;
      if (remembered) {
        issue = this.resolveProjectMapping(remembered.payload);
        sources.push({ provider: "Jira", status: "cached", message: `${ticketSymbol.key} · within configured freshness window`, fetchedAt: remembered.fetchedAt });
      } else {
        try {
          issue = await this.jira.getIssue(ticketSymbol.key) ?? undefined;
          if (issue) issue = this.resolveProjectMapping(issue);
          sources.push(issue
            ? { provider: "Jira", status: this.jira.mode === "live" ? "fresh" : "fixture", message: issue.key, fetchedAt: new Date().toISOString() }
            : { provider: "Jira", status: "error", message: `${ticketSymbol.key} was not found.` });
        } catch (error) {
          const cached = this.memory.resolveAlias(ticketSymbol.key);
          if (cached?.kind === "jira_ticket") {
            issue = cached.data as JiraIssue;
            sources.push({ provider: "Jira", status: "cached", message: `${error instanceof Error ? error.message : "Jira request failed."} Showing remembered ${ticketSymbol.key}.` });
          } else sources.push({ provider: "Jira", status: "error", message: error instanceof Error ? error.message : "Jira request failed." });
        }
      }
    }
    if (issue) {
      for (const reference of issue.linkedPullRequests) await fetchPullRequest(reference.owner, reference.repository, reference.number);
    }
    if (plan.operations.some(({ id }) => id === "tool_action")) {
      const toolSymbols = symbols.filter((symbol): symbol is Extract<WorkSymbol, { type: "tool" }> => symbol.type === "tool");
      for (const symbol of toolSymbols) {
        const definition = this.tools.list?.().find(({ id }) => id === symbol.key);
        const provider = definition?.name ?? symbol.key;
        try {
          const fallbackTarget = this.projects?.resolveText(text)?.id ?? this.projects?.list()[0]?.id ?? fixtureProject.id;
          const request = this.tools.resolveRequest?.(symbol.key, text, fallbackTarget) ?? { action: "list", target: fallbackTarget };
          const toolResult = await this.tools.run(symbol.key, request.action, request.target) ?? undefined;
          sources.push(toolResult ? { provider, status: this.tools.mode === "live" ? "fresh" : "fixture", message: `${toolResult.action} ${toolResult.target}`, fetchedAt: new Date().toISOString() } : { provider, status: "error", message: "No tool result returned." });
          if (toolResult) toolResults.push(toolResult);
        } catch (error) { sources.push({ provider, status: "error", message: error instanceof Error ? error.message : "Tool request failed." }); }
      }
    }

    const touched = this.ingest(issue, pullRequests, toolResults);
    const knowledgeQuery = plan.operations.some(({ id }) => id === "knowledge_query");
    const exactKnowledgeHits = symbols
      .filter((symbol): symbol is Extract<WorkSymbol, { type: "known_alias" }> => symbol.type === "known_alias")
      .map(({ entityId }) => this.memory.knowledgeHit(entityId))
      .filter((hit): hit is KnowledgeHit => Boolean(hit));
    const knowledgeHits = knowledgeQuery
      ? exactKnowledgeHits.length ? exactKnowledgeHits : this.memory.searchKnowledge(text)
      : [];
    const matchedHistory = !knowledgeHits.length && (knowledgeQuery || plan.operations.some(({ id }) => id === "general_query"))
      ? this.memory.searchInteractions(text)
      : [];
    const historyHits = matchedHistory.map((hit) => ({ ...hit, url: `${this.baseUrl}/history/${hit.sessionId}/${hit.id}` }));
    const knowledgeAnswer = knowledgeHits.length
      ? `Found ${knowledgeHits.length} local knowledge record${knowledgeHits.length === 1 ? "" : "s"}. Open a result to view its stored details.`
      : knowledgeQuery ? "No matching local knowledge has been stored yet." : undefined;
    const ruleContext = {
      intents: plan.operations.map(({ id }) => id),
      projects: [issue?.project.id, ...symbols.flatMap((symbol) => symbol.type === "known_alias" && symbol.kind === "project" ? [symbol.name] : [])].filter((value): value is string => Boolean(value)),
      repositories: [...pullRequests.map((pullRequest) => `${pullRequest.owner}/${pullRequest.repository}`), ...symbols.filter((symbol) => symbol.type === "github_repository").map((symbol) => `${symbol.owner}/${symbol.repository}`)],
      people: touched.filter(({ kind }) => kind === "person").flatMap(({ name, canonicalKey }) => [name, canonicalKey]),
      tools: symbols.filter((symbol) => symbol.type === "tool").map(({ key }) => key),
    };
    const matchedRules = this.ruleService?.match(ruleContext) ?? [];
    const compiled = compileCombinedOutput({ operations: plan.operations, issue, pullRequest: pullRequests[0], pullRequests, toolResult: toolResults[0], toolResults, knowledgeAnswer, request: text, intents: configuredIntents, rules: matchedRules, conversation: ancestors.map(({ question }) => question) });
    if (historyHits.length) {
      compiled.title = "Relevant history";
      compiled.text = historyHits.map((hit) => `### ${hit.question}\n\n${hit.summary}\n\n[Open full history item](${hit.url})`).join("\n\n---\n\n");
    } else if (plan.operations.length === 1 && plan.operations[0]?.id === "general_query" && this.assistant) {
      const answer = await this.assistant.answerGeneral(text);
      compiled.title = "Assistant response";
      compiled.text = answer.text;
      assistantProvider = answer.provider;
      assistantUse = "answered a general question";
    }
    const summaryLimit = this.settings?.get().contextSummaryCharacterLimit ?? 40_000;
    if (compiled.text.length > summaryLimit && this.assistant?.provider.available) {
      const summary = await this.assistant.summarise(compiled.text, text);
      if (summary) {
        compiled.text = `Derived context summary\n\n${summary.text}\n\nThe complete source evidence remains stored locally and unchanged.`;
        assistantProvider = summary.provider;
        assistantUse = "summarised an oversized result";
      }
    }
    if (knowledgeProposal) {
      compiled.title = "Confirm knowledge";
      compiled.text = `${knowledgeProposal.summary}\n\nScout will not change Knowledge until you confirm.`;
    }
    const failures = sources.filter(({ status }) => status === "error");
    if (!compiled.text && failures.length) compiled.text = `Required context unavailable\n${failures.map(({ provider, message }) => `- ${provider}: ${message}`).join("\n")}`;
    const entities = touched.map((entity) => ({ kind: entity.kind, name: entity.title ?? entity.name, detail: entity.canonicalKey }));
    if (knowledgeProposal?.kind === "repository_relationship") {
      const payload = knowledgeProposal.payload as { project?: { id?: string; name?: string }; owner?: string; repository?: string };
      if (payload.project?.id && payload.project.name && !entities.some(({ detail }) => detail === `project:${payload.project!.id}`)) {
        entities.push({ kind: "project", name: payload.project.name, detail: `project:${payload.project.id}` });
      }
      if (payload.owner && payload.repository) {
        const detail = `github:${payload.owner.toLowerCase()}/${payload.repository.toLowerCase()}`;
        if (!entities.some((entity) => entity.detail === detail)) entities.push({ kind: "github_repository", name: `${payload.owner}/${payload.repository}`, detail });
      }
    } else if (knowledgeProposal?.kind === "fact") {
      const payload = knowledgeProposal.payload as { entityId?: string; entityName?: string };
      const entity = payload.entityId ? this.memory.getEntity(payload.entityId) : undefined;
      if (entity && !entities.some(({ detail }) => detail === entity.canonicalKey)) entities.push({ kind: entity.kind, name: payload.entityName ?? entity.name, detail: entity.canonicalKey });
    }
    for (const interaction of ancestors) {
      const context = interaction.context as { entities?: QueryResult["entities"] } | undefined;
      for (const entity of context?.entities ?? []) if (!entities.some(({ detail }) => detail === entity.detail)) entities.push(entity);
    }
    knowledgeHits.forEach((hit) => {
      const canonicalKey = this.memory.getEntity(hit.id)?.canonicalKey ?? hit.id;
      if (!entities.some(({ detail }) => detail === canonicalKey)) entities.push({ kind: hit.kind, name: hit.title, detail: canonicalKey });
    });
    const countsBeforeInteraction = this.memory.counts();

    const result: QueryResult = {
      prompt: text,
      sessionId,
      interactionId,
      parentInteractionId,
      conversation: [...ancestors.map(({ id, question }) => ({ id, question, current: false })), { id: interactionId, question: text, current: true }],
      symbols,
      plan: plan.operations,
      requirements: plan.requirements,
      entities,
      outputTitle: compiled.title,
      output: compiled.text,
      knowledge: knowledgeHits.length ? knowledgeHits : issue ? [{
        id: touched.find(({ kind }) => kind === "jira_ticket")?.id ?? "",
        kind: "jira_ticket",
        title: `${issue.key} — ${issue.summary}`,
        summary: `Jira ticket · ${issue.status}`,
      }] : [],
      history: historyHits,
      rules: matchedRules.map(({ id, name, priority, scope, body }) => ({ id, name, priority, scope, body })),
      trace: [
        ...ancestors.map((interaction, index) => ({ label: `Ancestor ${index + 1}`, value: interaction.question })),
        ...symbols.map((symbol) => ({ label: "Symbol", value: symbol.type === "github_pull_request" ? `${symbol.owner}/${symbol.repository}#${symbol.number}` : symbol.type === "github_repository" ? `${symbol.owner}/${symbol.repository}` : symbol.type === "known_alias" ? symbol.key : symbol.key })),
        ...plan.operations.map((operation) => ({ label: "Intent", value: `${operation.id} — ${operation.reason}` })),
        ...plan.requirements.map((requirement) => ({ label: "Requirement", value: requirement })),
        ...matchedRules.map((rule) => ({ label: "Rule", value: `${rule.priority} · ${rule.id}` })),
        ...historyHits.map((hit) => ({ label: "History", value: `${hit.question} · ${hit.url}` })),
        ...(assistantProvider !== "none" ? [{ label: "Assistant", value: `${assistantProvider} · ${assistantUse || "assisted this result"}` }] : []),
      ],
      memory: `${countsBeforeInteraction.total} durable entities available; ${entities.length} resolved for this request. This interaction was stored in the current session.`,
      memoryAvailable: countsBeforeInteraction.total,
      memoryResolved: entities.length,
      memoryUpdates: touched.length,
      sources,
      executionMode: this.jira.mode,
      routingMode: assistantProvider === "none" ? "deterministic" : plan.operations.length === 1 && plan.operations[0]?.id === "general_query" ? "assisted" : "hybrid",
      knowledgeProposal: knowledgeProposal ? { id: knowledgeProposal.id, kind: knowledgeProposal.kind, summary: knowledgeProposal.summary } : undefined,
    };
    plan.operations.forEach(({ id }) => this.usage?.record("intent", id));
    matchedRules.forEach(({ id }) => this.usage?.record("rule", id));
    this.memory.recordInteraction({ id: interactionId, sessionId, parentInteractionId, question: text, plan, context: { symbols, entities, ancestorInteractionIds: ancestors.map(({ id }) => id) }, result, providerUsed: assistantProvider !== "none" ? assistantProvider : this.jira.mode });
    return result;
  }

  private mergeSymbols(primary: WorkSymbol[], inherited: WorkSymbol[]): WorkSymbol[] {
    const seen = new Set<string>();
    return [...primary, ...inherited].filter((symbol) => {
      const key = symbol.type === "github_pull_request" ? `${symbol.type}:${symbol.owner}/${symbol.repository}#${symbol.number}`
        : symbol.type === "github_repository" ? `${symbol.type}:${symbol.owner}/${symbol.repository}`
          : symbol.type === "known_alias" ? `${symbol.type}:${symbol.entityId}` : `${symbol.type}:${symbol.key}`;
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    });
  }

  private unresolvedFragment(text: string, plannedIds: string[], intents: IntentDefinition[]): string {
    const planned = intents.filter(({ id }) => plannedIds.includes(id));
    const resolvedPatterns: Record<string, RegExp> = {
      code_review: /code review|review (?:the )?(?:pr|pull request)|review https?:\/\/github/i,
      ticket_details: /show|details|tell me about|what do we know/i,
      start_ticket: /\bstart(?:ing)?\b|about to (?:start|work)|work(?:ing)? on/i,
      branch_name: /branch name|create (?:a )?branch|suggest (?:a )?branch/i,
      tool_action: /\b(?:stoker|git|webpage)\b/i,
      knowledge_query: /what do we know|knowledge|remembered|find in scout/i,
    };
    const fragments = text.split(/[,;]|\band\b/i).map((fragment) => fragment.trim()).filter((fragment) => fragment.split(/\s+/).length >= 3);
    return fragments.filter((fragment) => !planned.some((intent) =>
      intent.matcher.phrases.some((phrase) => fragment.toLowerCase().includes(phrase.toLowerCase())) || resolvedPatterns[intent.id]?.test(fragment),
    )).join("; ");
  }

  private ingest(issue: JiraIssue | undefined, pullRequests: PullRequestFixture[], toolResults: ToolFixtureResult[] = []): MemoryEntity[] {
    const touched = new Map<string, MemoryEntity>();
    const configuredProject = issue ? this.projects?.resolveJira(issue.key)
      : pullRequests[0] ? this.projects?.resolveRepository(`${pullRequests[0].owner}/${pullRequests[0].repository}`)
        : toolResults.map((result) => this.projects?.resolveReference(result.target)).find(Boolean);
    const projectDefinition = configuredProject ?? fixtureProject;
    let project: MemoryEntity | undefined;
    const ensureProject = () => {
      if (project) return project;
      project = this.memory.upsertEntity({ kind: "project", canonicalKey: `project:${projectDefinition.id}`, name: projectDefinition.name, data: projectDefinition });
      projectDefinition.aliases.forEach((alias) => this.memory.attachAlias(project!.id, alias));
      projectDefinition.jiraProjects.forEach((key) => this.memory.addFact({ entityId: project!.id, category: "jira_project", text: key, origin: "deterministic", confidence: 1 }));
      projectDefinition.githubRepositories.forEach((repository) => this.memory.addFact({ entityId: project!.id, category: "github_repository", text: repository, origin: "deterministic", confidence: 1 }));
      touched.set(project.id, project);
      return project;
    };

    if (issue) {
      const snapshot = this.memory.storeSourceSnapshot("jira", "issue", issue.key, issue);
      const ticket = this.memory.upsertEntity({ kind: "jira_ticket", canonicalKey: `jira:${issue.key}`, name: issue.key, title: `${issue.key} — ${issue.summary}`, data: issue });
      this.memory.attachAlias(ticket.id, issue.key);
      this.memory.linkEntitySource(ticket.id, snapshot);
      this.memory.linkEntities(ticket.id, "belongs_to", ensureProject().id, snapshot);
      this.memory.linkEntitySource(ensureProject().id, snapshot);
      this.memory.addFact({ entityId: ticket.id, category: "status", text: issue.status, origin: "source", confidence: 1, sourceSnapshotId: snapshot });
      this.memory.addFact({ entityId: ticket.id, category: "description", text: issue.description, origin: "source", confidence: 1, sourceSnapshotId: snapshot });
      issue.comments.forEach((comment) => this.memory.addFact({ entityId: ticket.id, category: "jira_comment", text: `${comment.author}${comment.createdAt ? ` · ${comment.createdAt}` : ""}\n${comment.body}`, origin: "source", confidence: 1, sourceSnapshotId: snapshot }));
      touched.set(ticket.id, ticket);
      const people = [
        { name: issue.reporter, relation: "reported_by" },
        { name: issue.creator, relation: "created_by" },
        { name: issue.assignee, relation: "assigned_to" },
        ...issue.comments.map(({ author }) => ({ name: author, relation: "commented_by" })),
      ].filter((person): person is { name: string; relation: string } => Boolean(person.name));
      people.forEach(({ name, relation }) => {
        const person = this.memory.upsertEntity({ kind: "person", canonicalKey: `person:jira:${name.toLowerCase().replace(/[^a-z0-9]+/g, "-")}`, name, data: { provider: "jira" } });
        this.memory.attachAlias(person.id, name);
        this.memory.linkEntities(ticket.id, relation, person.id, snapshot);
        this.memory.linkEntitySource(person.id, snapshot);
        touched.set(person.id, person);
      });
    }

    for (const pullRequest of pullRequests) {
      const key = `${pullRequest.owner}/${pullRequest.repository}`;
      const snapshot = this.memory.storeSourceSnapshot("github", "pull_request", `${key}#${pullRequest.number}`, pullRequest);
      const repository = this.memory.upsertEntity({ kind: "github_repository", canonicalKey: `github:${key.toLowerCase()}`, name: key, data: { owner: pullRequest.owner, repository: pullRequest.repository } });
      const pr = this.memory.upsertEntity({ kind: "github_pull_request", canonicalKey: `github:${key.toLowerCase()}#${pullRequest.number}`, name: `${key}#${pullRequest.number}`, title: pullRequest.title, data: pullRequest });
      this.memory.linkEntitySource(repository.id, snapshot);
      this.memory.linkEntitySource(pr.id, snapshot);
      this.memory.attachAlias(repository.id, key);
      this.memory.attachAlias(pr.id, `PR #${pullRequest.number}`);
      this.memory.linkEntities(pr.id, "belongs_to", repository.id, snapshot);
      this.memory.linkEntities(repository.id, "belongs_to", ensureProject().id, snapshot);
      this.memory.linkEntitySource(ensureProject().id, snapshot);
      const ticket = issue ? touched.get(this.memoryKeyForIssue(issue)) : undefined;
      if (ticket) this.memory.linkEntities(pr.id, "implements", ticket.id, snapshot);
      this.memory.addFact({ entityId: pr.id, category: "description", text: pullRequest.body || "No pull request description was provided.", origin: "source", confidence: 1, sourceSnapshotId: snapshot });
      (pullRequest.reviews ?? []).forEach((review) => this.memory.addFact({ entityId: pr.id, category: "review", text: `${review.author} · ${review.state}${review.submittedAt ? ` · ${review.submittedAt}` : ""}\n${review.body || "No review body."}`, origin: "source", confidence: 1, sourceSnapshotId: snapshot }));
      pullRequest.reviewComments.forEach((comment) => this.memory.addFact({ entityId: pr.id, category: "review_comment", text: `${comment.author} · ${comment.path}:${comment.line}\n${comment.body}`, origin: "source", confidence: 1, sourceSnapshotId: snapshot }));
      (pullRequest.issueComments ?? []).forEach((comment) => this.memory.addFact({ entityId: pr.id, category: "issue_comment", text: `${comment.author}${comment.createdAt ? ` · ${comment.createdAt}` : ""}\n${comment.body}`, origin: "source", confidence: 1, sourceSnapshotId: snapshot }));
      (pullRequest.commits ?? []).forEach((commit) => this.memory.addFact({ entityId: pr.id, category: "commit", text: `${commit.sha.slice(0, 12)} · ${commit.author}\n${commit.message}`, origin: "source", confidence: 1, sourceSnapshotId: snapshot }));
      pullRequest.files.forEach((file) => this.memory.addFact({ entityId: pr.id, category: "changed_file", text: `${file.path} · ${file.status}`, origin: "source", confidence: 1, sourceSnapshotId: snapshot }));
      touched.set(repository.id, repository);
      touched.set(pr.id, pr);
      const people = [
        { name: pullRequest.author, relation: "authored_by" },
        ...pullRequest.reviewers.map((name) => ({ name, relation: "reviewed_by" })),
        ...(pullRequest.reviews ?? []).map(({ author: name }) => ({ name, relation: "reviewed_by" })),
        ...pullRequest.reviewComments.map(({ author }) => ({ name: author, relation: "commented_by" })),
        ...(pullRequest.issueComments ?? []).map(({ author }) => ({ name: author, relation: "commented_by" })),
      ];
      people.forEach(({ name, relation }) => {
        const person = this.memory.upsertEntity({ kind: "person", canonicalKey: `person:github:${name.toLowerCase().replace(/[^a-z0-9]+/g, "-")}`, name, data: { provider: "github" } });
        this.memory.attachAlias(person.id, name);
        this.memory.linkEntities(pr.id, relation, person.id, snapshot);
        this.memory.linkEntitySource(person.id, snapshot);
        touched.set(person.id, person);
      });
    }

    for (const toolResult of toolResults) {
      const snapshot = this.memory.storeSourceSnapshot("tool", toolResult.tool, `${toolResult.action}:${toolResult.target}`, toolResult);
      const toolTitles: Record<string, string> = { stoker: "Stoker", git: "Git", webpage: "Webpage reader", github_pr: "GitHub PR Evidence" };
      const tool = this.memory.upsertEntity({ kind: "tool", canonicalKey: `tool:${toolResult.tool}`, name: toolResult.tool, title: toolTitles[toolResult.tool] ?? toolResult.tool.replaceAll("_", " "), data: { action: toolResult.action, target: toolResult.target, recordCount: toolResult.records?.length ?? 0 } });
      this.memory.linkEntitySource(tool.id, snapshot);
      this.memory.attachAlias(tool.id, toolResult.tool);
      const matchedProject = this.projects?.resolveReference(toolResult.target);
      if (matchedProject) {
        this.memory.linkEntities(tool.id, "targets", ensureProject().id, snapshot);
        this.memory.linkEntitySource(ensureProject().id, snapshot);
      }
      (toolResult.sites ?? []).forEach((siteName) => {
        if (matchedProject) this.memory.addFact({ entityId: ensureProject().id, category: "staging_site", text: siteName, origin: "source", confidence: 1, sourceSnapshotId: snapshot });
        const record = toolResult.records?.find((item) => `${item.Handle}-${item.Alias}`.toLowerCase() === siteName || item.Handle === siteName);
        const site = this.memory.upsertEntity({ kind: "site", canonicalKey: `site:${siteName}`, name: siteName, data: record ?? {} });
        this.memory.attachAlias(site.id, siteName);
        if (matchedProject) this.memory.linkEntities(site.id, "belongs_to", ensureProject().id, snapshot);
        this.memory.linkEntities(site.id, "discovered_by", tool.id, snapshot);
        this.memory.linkEntitySource(site.id, snapshot);
        touched.set(site.id, site);
      });
      touched.set(tool.id, tool);
    }
    return [...touched.values()];
  }

  private memoryKeyForIssue(issue: JiraIssue): string {
    const row = this.memory.listAliases().find((alias) => alias.alias.toUpperCase() === issue.key);
    return row?.entityId ?? "";
  }

  private resolveProjectMapping(issue: JiraIssue): JiraIssue {
    const project = this.projects?.resolveJira(issue.key) ?? fixtureProject;
    const jiraProject = issue.key.split("-")[0]?.toUpperCase();
    if (!jiraProject || !project.jiraProjects.includes(jiraProject)) return issue;
    if (issue.project.id === project.id && issue.project.branchAlias === project.branchAlias) return issue;
    return {
      ...issue,
      sourceProject: { id: issue.project.id, name: issue.project.name },
      project: { id: project.id, name: project.name, branchAlias: project.branchAlias },
    };
  }
}
import { randomUUID } from "node:crypto";
