import type { WorkSymbol } from "./symbols.js";
import type { IntentDefinition } from "./intents.js";

export type IntentId = string;

export interface PlannedIntent {
  id: IntentId;
  confidence: number;
  reason: string;
  description: string;
  requirements: string[];
  dependsOn: IntentId[];
}

export interface QueryPlan {
  operations: PlannedIntent[];
  requirements: string[];
}

function jiraKeys(symbols: WorkSymbol[]): string[] {
  return symbols.filter((symbol): symbol is Extract<WorkSymbol, { type: "jira_ticket" }> => symbol.type === "jira_ticket").map(({ key }) => key);
}

export function planIntents(text: string, symbols: WorkSymbol[], configured?: IntentDefinition[]): QueryPlan {
  const lower = text.toLowerCase();
  const definitions = new Map(configured?.map((intent) => [intent.id, intent]) ?? []);
  const enabled = (id: string) => definitions.get(id)?.enabled ?? true;
  const phraseMatch = (id: string, fallback: RegExp) => {
    const intent = definitions.get(id);
    return fallback.test(lower) || Boolean(intent?.matcher.phrases.some((phrase) => lower.includes(phrase.toLowerCase())));
  };
  const tickets = jiraKeys(symbols);
  const pullRequests = symbols.filter((symbol): symbol is Extract<WorkSymbol, { type: "github_pull_request" }> => symbol.type === "github_pull_request");
  const tools = symbols.filter((symbol): symbol is Extract<WorkSymbol, { type: "tool" }> => symbol.type === "tool");
  const operations: PlannedIntent[] = [];
  const ticketRequirements = tickets.flatMap((key) => [`jira.issue:${key}`, `project.for_ticket:${key}`]);

  if (enabled("code_review") && pullRequests.length && phraseMatch("code_review", /code review|review (?:the )?(?:pr|pull request)|review https?:\/\/github/i)) {
    const reference = pullRequests[0]!;
    const key = `${reference.owner}/${reference.repository}#${reference.number}`;
    operations.push({
      id: "code_review",
      confidence: 1,
      reason: "review wording + GitHub PR",
      description: "Gather the pull request, changed files, review feedback, people and linked ticket context.",
      requirements: [`github.pull_request:${key}`, `github.pull_request_files:${key}`, `github.pull_request_reviews:${key}`],
      dependsOn: [],
    });
  }

  if (enabled("ticket_details") && tickets.length && phraseMatch("ticket_details", /show|details|tell me about|what do we know/)) {
    operations.push({
      id: "ticket_details",
      confidence: 0.98,
      reason: "details wording + Jira ticket",
      description: "Read remembered ticket knowledge and refresh it through the fixture boundary.",
      requirements: ticketRequirements,
      dependsOn: [],
    });
  }

  if (enabled("start_ticket") && tickets.length && phraseMatch("start_ticket", /\bstart(?:ing)?\b|about to (?:start|work)|work(?:ing)? on/)) {
    operations.push({
      id: "start_ticket",
      confidence: 0.96,
      reason: "work-start wording + Jira ticket",
      description: "Resolve the ticket and project, then compile the context needed to begin work.",
      requirements: ticketRequirements,
      dependsOn: [],
    });
  }

  if (enabled("branch_name") && tickets.length && phraseMatch("branch_name", /branch name|create (?:a )?branch|suggest (?:a )?branch/)) {
    const ticketDependency = operations.find(({ id }) => id === "ticket_details")?.id
      ?? operations.find(({ id }) => id === "start_ticket")?.id;
    operations.push({
      id: "branch_name",
      confidence: 1,
      reason: "explicit branch operation + Jira ticket",
      description: "Use the ticket key, project alias and up to five meaningful suffix words, excluding filler and repeated project words.",
      requirements: ticketRequirements,
      dependsOn: ticketDependency ? [ticketDependency] : [],
    });
  }

  if (enabled("tool_action")) tools.forEach((tool) => {
    operations.push({
      id: "tool_action",
      confidence: 1,
      reason: `registered tool mentioned: ${tool.key}`,
      description: "Run the registered tool action through its validated safety boundary and retain structured evidence.",
      requirements: [`tool:${tool.key}`, "project.for_tool_target"],
      dependsOn: [],
    });
  });

  if (enabled("knowledge_query") && !tickets.length && !pullRequests.length && phraseMatch("knowledge_query", /what do we know|knowledge|remembered|find in scout/)) {
    operations.push({
      id: "knowledge_query",
      confidence: 0.9,
      reason: "explicit local knowledge wording",
      description: "Search local entities and aliases without expanding raw interaction history.",
      requirements: ["memory.search"],
      dependsOn: [],
    });
  }

  const builtInIds = new Set(["code_review", "start_ticket", "ticket_details", "branch_name", "knowledge_query", "general_query", "tool_action"]);
  for (const intent of configured ?? []) {
    if (!intent.enabled || builtInIds.has(intent.id)) continue;
    const phrase = intent.matcher.phrases.find((candidate) => lower.includes(candidate.toLowerCase()));
    const present = new Set(symbols.map(({ type }) => type));
    const symbolsMatch = intent.matcher.symbols.every((type) => present.has(type));
    if ((phrase || !intent.matcher.phrases.length) && symbolsMatch) operations.push({ id: intent.id, confidence: 0.92, reason: phrase ? `configured phrase: ${phrase}` : `configured symbols: ${intent.matcher.symbols.join(", ")}`, description: intent.description, requirements: intent.requirements, dependsOn: [] });
  }

  if (!operations.length && enabled("general_query")) {
    operations.push({
      id: "general_query",
      confidence: 0.7,
      reason: "no registered work intent matched",
      description: "Use the optional general assistant without injecting unrelated work context, or explain that no provider is configured.",
      requirements: [],
      dependsOn: [],
    });
  }

  return {
    operations,
    requirements: [...new Set(operations.flatMap(({ requirements }) => requirements))],
  };
}
