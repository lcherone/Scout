import { readFileSync, renameSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { z } from "zod";
import type { WorkSymbol } from "./symbols.js";
import type { UsageStore, UsageStat } from "./usage.js";

const symbolTypeSchema = z.enum(["jira_ticket", "github_pull_request", "github_repository", "tool", "known_alias"]);
export const intentSchema = z.object({
  id: z.string().trim().min(2).max(64).regex(/^[a-z][a-z0-9_]*$/, "Use lowercase letters, numbers and underscores."),
  name: z.string().trim().min(2).max(80),
  description: z.string().trim().min(4).max(500),
  enabled: z.boolean(),
  matcher: z.object({
    phrases: z.array(z.string().trim().min(2).max(120)).max(30),
    symbols: z.array(symbolTypeSchema).max(5),
  }).refine((matcher) => matcher.phrases.length > 0 || matcher.symbols.length > 0, "Add at least one phrase or symbol matcher."),
  requirements: z.array(z.string().trim().min(1).max(120)).max(30),
  output: z.object({
    type: z.enum(["builtin", "template"]),
    template: z.string().trim().max(4000).optional(),
  }).refine((output) => output.type === "builtin" || Boolean(output.template), "Template output requires template text."),
  examples: z.array(z.string().trim().min(2).max(500)).min(1).max(20),
});

export type IntentDefinition = z.infer<typeof intentSchema>;
export type IntentRecord = IntentDefinition & { source: "built-in" | "manual" | "assisted"; overridden: boolean; usage: UsageStat };

export const builtInIntents: IntentDefinition[] = [
  { id: "code_review", name: "Code review", description: "Gather a pull request and compile review context.", enabled: true, matcher: { phrases: ["code review", "review the pr", "review pull request"], symbols: ["github_pull_request"] }, requirements: ["github.pull_request"], output: { type: "builtin" }, examples: ["Review https://github.com/example-org/sample-storefront/pull/42"] },
  { id: "start_ticket", name: "Start a ticket", description: "Resolve the context needed to begin ticket work.", enabled: true, matcher: { phrases: ["before i start", "start ticket", "work on"], symbols: ["jira_ticket"] }, requirements: ["jira.issue", "project.for_ticket"], output: { type: "builtin" }, examples: ["Before I start DEMO-1042, prepare the work"] },
  { id: "ticket_details", name: "Ticket details", description: "Fetch and display Jira ticket details.", enabled: true, matcher: { phrases: ["show details", "ticket details", "tell me about", "what do we know"], symbols: ["jira_ticket"] }, requirements: ["jira.issue", "project.for_ticket"], output: { type: "builtin" }, examples: ["Show details about DEMO-1042"] },
  { id: "branch_name", name: "Create a branch", description: "Create a project-aware ticket branch with no more than five meaningful suffix words.", enabled: true, matcher: { phrases: ["branch name", "create a branch", "suggest a branch"], symbols: ["jira_ticket"] }, requirements: ["jira.issue", "project.for_ticket"], output: { type: "builtin" }, examples: ["Create a branch name for DEMO-1042"] },
  { id: "knowledge_update", name: "Update knowledge", description: "Prepare an explicit statement as a confirmation-gated Knowledge update.", enabled: true, matcher: { phrases: ["remember that", "main repo for", "main repository for"], symbols: [] }, requirements: ["memory.proposal", "user.confirmation"], output: { type: "builtin" }, examples: ["The main repo for Atlas Demo Store is https://github.com/example-org/atlas-demo-store"] },
  { id: "knowledge_query", name: "Knowledge query", description: "Search stored local knowledge.", enabled: true, matcher: { phrases: ["what do we know", "knowledge", "remembered", "find in scout"], symbols: [] }, requirements: ["memory.search"], output: { type: "builtin" }, examples: ["What do we know about Atlas Demo Store?"] },
  { id: "tool_action", name: "Tool action", description: "Resolve a registered tool action without arbitrary execution.", enabled: true, matcher: { phrases: ["use stoker"], symbols: ["tool"] }, requirements: ["tool", "project.for_tool_target"], output: { type: "builtin" }, examples: ["Use stoker to list atlas-demo"] },
  { id: "general_query", name: "General query", description: "Fallback when no configured work intent matches.", enabled: true, matcher: { phrases: ["__fallback__"], symbols: [] }, requirements: [], output: { type: "builtin" }, examples: ["Explain dependency injection"] },
];

interface StoredIntent extends IntentDefinition { source?: "manual" | "assisted" }

export class IntentService {
  readonly filename: string;
  constructor(configDirectory: string, private readonly usage: UsageStore) {
    this.filename = resolve(configDirectory, "intents.json");
    if (!this.readStored()) this.writeStored([]);
  }

  list(): IntentRecord[] {
    const stored = this.readStored() ?? [];
    const overrides = new Map(stored.map((intent) => [intent.id, intent]));
    const builtIns = builtInIntents.map((definition) => {
      const override = overrides.get(definition.id);
      if (override) overrides.delete(definition.id);
      return this.record(override ?? definition, "built-in", Boolean(override));
    });
    return [...builtIns, ...[...overrides.values()].map((intent) => this.record(intent, intent.source ?? "manual", false))];
  }

  get(id: string): IntentRecord | undefined { return this.list().find((intent) => intent.id === id); }

  validate(input: unknown) { return intentSchema.safeParse(input); }

  save(input: unknown, source: "manual" | "assisted" = "manual"): IntentRecord {
    const definition = intentSchema.parse(input);
    const stored = this.readStored() ?? [];
    const existingIndex = stored.findIndex(({ id }) => id === definition.id);
    const next = { ...definition, source } satisfies StoredIntent;
    if (existingIndex >= 0) stored[existingIndex] = next; else stored.push(next);
    this.writeStored(stored);
    return this.get(definition.id)!;
  }

  setEnabled(id: string, enabled: boolean): IntentRecord {
    const current = this.get(id);
    if (!current) throw new Error("Intent not found.");
    return this.save({ ...current, enabled }, current.source === "assisted" ? "assisted" : "manual");
  }

  remove(id: string): void {
    const stored = this.readStored() ?? [];
    if (!stored.some((intent) => intent.id === id)) throw new Error("Intent has no local override to remove.");
    this.writeStored(stored.filter((intent) => intent.id !== id));
  }

  test(input: unknown, text: string, symbols: WorkSymbol[]) {
    const intent = intentSchema.parse(input);
    const phrase = intent.matcher.phrases.find((candidate) => text.toLowerCase().includes(candidate.toLowerCase()));
    const presentTypes = new Set(symbols.map(({ type }) => type));
    const requiredSymbolsMatch = intent.matcher.symbols.every((type) => presentTypes.has(type));
    const matched = intent.enabled && intent.id !== "general_query" && Boolean(phrase || (!intent.matcher.phrases.length && requiredSymbolsMatch)) && requiredSymbolsMatch;
    return { matched, reason: matched ? [phrase ? `phrase “${phrase}”` : undefined, intent.matcher.symbols.length ? `symbols ${intent.matcher.symbols.join(", ")}` : undefined].filter(Boolean).join(" + ") : "The enabled matcher did not match this example.", preview: matched ? this.preview(intent, text) : "No output would be compiled." };
  }

  preview(intent: IntentDefinition, text: string): string {
    return intent.output.type === "template"
      ? intent.output.template!.replaceAll("{{request}}", text)
      : `Built-in ${intent.name} compiler would run for:\n${text}`;
  }

  private record(definition: IntentDefinition, source: IntentRecord["source"], overridden: boolean): IntentRecord {
    return { ...definition, source, overridden, usage: this.usage.get("intent", definition.id) };
  }

  private readStored(): StoredIntent[] | undefined {
    try {
      return z.array(intentSchema.extend({ source: z.enum(["manual", "assisted"]).optional() })).parse(JSON.parse(readFileSync(this.filename, "utf8")));
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") return undefined;
      throw error;
    }
  }

  private writeStored(intents: StoredIntent[]): void {
    const temporary = `${this.filename}.tmp`;
    writeFileSync(temporary, `${JSON.stringify(intents, null, 2)}\n`, { mode: 0o600 });
    renameSync(temporary, this.filename);
  }
}
