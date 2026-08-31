import { readdirSync, readFileSync, renameSync, unlinkSync, writeFileSync } from "node:fs";
import { basename, resolve } from "node:path";
import { z } from "zod";
import type { ScoutPaths } from "./config.js";
import type { UsageStore, UsageStat } from "./usage.js";

export const ruleScopeSchema = z.enum(["global", "intent", "project", "repository", "person", "tool"]);
export const ruleSchema = z.object({
  id: z.string().trim().min(2).max(64).regex(/^[a-z][a-z0-9-]*$/, "Use lowercase letters, numbers and hyphens."),
  name: z.string().trim().min(2).max(100),
  enabled: z.boolean(),
  priority: z.number().int().min(-100).max(100),
  scope: ruleScopeSchema,
  targets: z.array(z.string().trim().min(1).max(160)).max(30),
  body: z.string().trim().min(4).max(10_000),
});
export type RuleDefinition = z.infer<typeof ruleSchema>;
export type RuleRecord = RuleDefinition & { filename: string; usage: UsageStat };
export interface RuleContext { intents: string[]; projects: string[]; repositories: string[]; people: string[]; tools: string[] }

const directoryForScope: Record<RuleDefinition["scope"], string> = { global: "global", intent: "intents", project: "projects", repository: "repositories", person: "people", tool: "tools" };

function quoted(value: string) { return JSON.stringify(value); }
function serialize(rule: RuleDefinition): string {
  return `---\nid: ${rule.id}\nname: ${quoted(rule.name)}\nenabled: ${rule.enabled}\npriority: ${rule.priority}\nscope: ${rule.scope}\ntargets: ${quoted(rule.targets.join(","))}\n---\n\n${rule.body.trim()}\n`;
}

export function parseRuleMarkdown(markdown: string): RuleDefinition {
  const match = /^---\n([\s\S]*?)\n---\n?([\s\S]*)$/m.exec(markdown);
  if (!match) throw new Error("Rule must start with YAML frontmatter between --- lines.");
  const meta: Record<string, string> = {};
  match[1]!.split("\n").forEach((line) => {
    const separator = line.indexOf(":");
    if (separator > 0) meta[line.slice(0, separator).trim()] = line.slice(separator + 1).trim();
  });
  const unquote = (value = "") => {
    try { return value.startsWith('"') ? JSON.parse(value) as string : value; } catch { return value; }
  };
  return ruleSchema.parse({ id: meta.id, name: unquote(meta.name), enabled: meta.enabled === "true", priority: Number(meta.priority), scope: meta.scope, targets: unquote(meta.targets).split(",").map((item) => item.trim()).filter(Boolean), body: match[2]!.trim() });
}

export class RuleService {
  constructor(private readonly paths: ScoutPaths, private readonly usage: UsageStore) {}

  list(): RuleRecord[] {
    const records: RuleRecord[] = [];
    for (const scopeDirectory of this.paths.ruleScopes) {
      for (const filename of readdirSync(scopeDirectory).filter((name) => name.endsWith(".md"))) {
        const full = resolve(scopeDirectory, filename);
        const rule = parseRuleMarkdown(readFileSync(full, "utf8"));
        records.push({ ...rule, filename: full, usage: this.usage.get("rule", rule.id) });
      }
    }
    return records.sort((left, right) => right.priority - left.priority || left.name.localeCompare(right.name));
  }

  get(id: string) { return this.list().find((rule) => rule.id === id); }
  validate(input: unknown) { return ruleSchema.safeParse(input); }

  save(input: unknown): RuleRecord {
    const rule = ruleSchema.parse(input);
    const existing = this.get(rule.id);
    const filename = resolve(this.paths.rules, directoryForScope[rule.scope], `${rule.id}.md`);
    const temporary = `${filename}.tmp`;
    writeFileSync(temporary, serialize(rule), { mode: 0o600 });
    renameSync(temporary, filename);
    if (existing && existing.filename !== filename) unlinkSync(existing.filename);
    return this.get(rule.id)!;
  }

  saveMarkdown(markdown: string) { return this.save(parseRuleMarkdown(markdown)); }

  setEnabled(id: string, enabled: boolean) {
    const current = this.get(id);
    if (!current) throw new Error("Rule not found.");
    return this.save({ ...current, enabled });
  }

  remove(id: string): void {
    const current = this.get(id);
    if (!current) throw new Error("Rule not found.");
    unlinkSync(current.filename);
  }

  match(context: RuleContext): RuleRecord[] {
    return this.list().filter((rule) => rule.enabled && this.matches(rule, context));
  }

  preview(input: unknown, context: RuleContext) {
    const rule = ruleSchema.parse(input);
    const matched = rule.enabled && this.matches(rule, context);
    return { matched, reason: matched ? `${rule.scope} scope matched; priority ${rule.priority}` : rule.enabled ? `${rule.scope} scope did not match the supplied context` : "Disabled rules never match", injection: matched ? rule.body : "Nothing would be injected." };
  }

  toMarkdown(input: unknown) { return serialize(ruleSchema.parse(input)); }

  private matches(rule: RuleDefinition, context: RuleContext): boolean {
    if (rule.scope === "global") return true;
    const values = rule.scope === "intent" ? context.intents : rule.scope === "project" ? context.projects : rule.scope === "repository" ? context.repositories : rule.scope === "person" ? context.people : context.tools;
    const normalized = new Set(values.map((value) => value.toLowerCase()));
    return rule.targets.some((target) => normalized.has(target.toLowerCase()));
  }
}
