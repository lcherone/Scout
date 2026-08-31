import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { lookup } from "node:dns/promises";
import { existsSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { isIP } from "node:net";
import { homedir } from "node:os";
import { resolve } from "node:path";
import { performance } from "node:perf_hooks";
import { z } from "zod";
import type { ToolRunner } from "./integrations.js";
import { fixturePullRequest, type ToolFixtureResult } from "./fixtures.js";
import type { UsageStat, UsageStore } from "./usage.js";

const toolActionSchema = z.object({
  mode: z.enum(["read", "write", "dangerous"]),
  inputType: z.enum(["string", "slug", "path", "url"]).default("string"),
  description: z.string().trim().min(4).max(300).optional(),
  exampleTarget: z.string().trim().min(1).max(240).optional(),
  args: z.array(z.string().trim().min(1).max(300)).min(1).max(30),
  targetPattern: z.string().trim().min(1).max(500),
});

const githubPrTargetPattern = "^(?:https://github\\.com/[a-zA-Z0-9_.-]+/[a-zA-Z0-9_.-]+/pull/[1-9][0-9]*|[a-zA-Z0-9_.-]+/[a-zA-Z0-9_.-]+#[1-9][0-9]*|#[1-9][0-9]*|[1-9][0-9]*)$";
const githubPrViewFields = "number,title,state,url,isDraft,author,baseRefName,headRefName,headRefOid,reviewDecision,mergeStateStatus,mergeable,changedFiles,additions,deletions,files,commits,reviews,comments,statusCheckRollup,body,updatedAt";

export const toolDefinitionSchema = z.object({
  id: z.string().trim().min(2).max(64).regex(/^[a-z][a-z0-9_-]*$/, "Use lowercase letters, numbers, underscores and hyphens."),
  name: z.string().trim().min(2).max(80),
  description: z.string().trim().min(4).max(500),
  enabled: z.boolean(),
  aliases: z.array(z.string().trim().min(2).max(80)).max(30).default([]),
  triggers: z.array(z.string().trim().min(2).max(120)).max(30).default([]),
  type: z.enum(["cli", "http", "adapter"]),
  command: z.string().trim().min(1).max(120).optional(),
  adapter: z.string().trim().min(1).max(80).optional(),
  timeoutMs: z.number().int().min(250).max(120_000).default(10_000),
  maxOutputBytes: z.number().int().min(1_024).max(2_000_000).default(262_144),
  allowPrivateNetwork: z.boolean().default(false),
  actions: z.record(z.string().regex(/^[a-z][a-z0-9_-]*$/), toolActionSchema),
}).superRefine((tool, context) => {
  if (tool.type === "cli" && !tool.command) context.addIssue({ code: "custom", message: "CLI tools require a command.", path: ["command"] });
  if ((tool.type === "adapter" || tool.type === "http") && !tool.adapter) context.addIssue({ code: "custom", message: "Adapter-backed tools require an adapter.", path: ["adapter"] });
  if (!Object.keys(tool.actions).length) context.addIssue({ code: "custom", message: "Add at least one action.", path: ["actions"] });
  if (tool.command && !/^[a-zA-Z0-9._-]+$/.test(tool.command)) context.addIssue({ code: "custom", message: "Use an executable name only, without a path or shell syntax.", path: ["command"] });
  for (const [name, action] of Object.entries(tool.actions)) {
    try { new RegExp(action.targetPattern); } catch { context.addIssue({ code: "custom", message: `Action ${name} has an invalid target pattern.`, path: ["actions", name, "targetPattern"] }); }
    if (action.args.some((argument) => /[;&|`$<>\n\r]/.test(argument))) context.addIssue({ code: "custom", message: `Action ${name} contains shell syntax.`, path: ["actions", name, "args"] });
  }
});

export type ToolDefinition = z.infer<typeof toolDefinitionSchema>;
interface StoredTool extends ToolDefinition { source?: "manual"; testedAt?: string; testedFingerprint?: string }
export type ToolRecord = ToolDefinition & { source: "built-in" | "manual"; overridden: boolean; supported: boolean; tested: boolean; testedAt?: string; usage: UsageStat };

const builtInTools: ToolDefinition[] = [
  {
    id: "stoker", name: "Stoker", description: "Read deployments, sites, domains, servers, users, jobs and related infrastructure through the stack Vagrant machine.", enabled: true,
    aliases: ["stoker", "stoker cli"], triggers: ["list staging", "list deployments", "list sites", "list domains", "list servers", "list users", "list jobs", "dns records", "site associations", "deployment groups"], type: "adapter", adapter: "stoker", timeoutMs: 60_000, maxOutputBytes: 1_000_000, allowPrivateNetwork: false,
    actions: {
      list: { mode: "read", inputType: "slug", description: "List staging deployments for one project/site handle.", exampleTarget: "atlas-demo", args: ["--disable-update-check", "--no-ansi", "--no-interaction", "deployment:list", "-e", "staging", "{target}"], targetPattern: "^[a-zA-Z0-9._-]+$" },
      local: { mode: "read", inputType: "slug", description: "List local deployments for one project/site handle.", exampleTarget: "atlas-demo", args: ["--disable-update-check", "--no-ansi", "--no-interaction", "deployment:list", "-e", "local", "--local", "--all", "{target}"], targetPattern: "^[a-zA-Z0-9._-]+$" },
      sites: { mode: "read", inputType: "string", description: "List every configured Stoker site.", exampleTarget: "all", args: ["--disable-update-check", "--no-ansi", "--no-interaction", "site:list"], targetPattern: "^all$" },
      domains: { mode: "read", inputType: "string", description: "List every configured domain.", exampleTarget: "all", args: ["--disable-update-check", "--no-ansi", "--no-interaction", "domain:list"], targetPattern: "^all$" },
      servers: { mode: "read", inputType: "string", description: "List Stoker servers and their tools versions.", exampleTarget: "all", args: ["--disable-update-check", "--no-ansi", "--no-interaction", "server:list"], targetPattern: "^all$" },
      users: { mode: "read", inputType: "string", description: "List Stoker users.", exampleTarget: "all", args: ["--disable-update-check", "--no-ansi", "--no-interaction", "user:list"], targetPattern: "^all$" },
      jobs: { mode: "read", inputType: "slug", description: "List jobs for one Stoker machine across all users.", exampleTarget: "demo-machine", args: ["--disable-update-check", "--no-ansi", "--no-interaction", "job:list", "-m", "{target}", "--user", "all"], targetPattern: "^[a-zA-Z0-9._-]+$" },
      records: { mode: "read", inputType: "string", description: "List DNS records for one domain.", exampleTarget: "example.com", args: ["--disable-update-check", "--no-ansi", "--no-interaction", "record:list", "{target}"], targetPattern: "^(?=.{1,160}$)[a-zA-Z0-9.-]+$" },
      associations: { mode: "read", inputType: "slug", description: "List domain associations for one site handle.", exampleTarget: "atlas-demo", args: ["--disable-update-check", "--no-ansi", "--no-interaction", "site:association:list", "{target}"], targetPattern: "^[a-zA-Z0-9._-]+$" },
      deployment_groups: { mode: "read", inputType: "slug", description: "List staging deployment groups for one site handle.", exampleTarget: "atlas-demo", args: ["--disable-update-check", "--no-ansi", "--no-interaction", "deployment:group:list", "-e", "staging", "{target}"], targetPattern: "^[a-zA-Z0-9._-]+$" },
      commands: { mode: "read", inputType: "string", description: "Discover the canonical commands supported by the installed Stoker build.", exampleTarget: "installed", args: ["--disable-update-check", "--no-ansi", "--no-interaction", "list", "--format=json"], targetPattern: "^installed$" },
      version: { mode: "read", inputType: "string", description: "Read the installed Stoker version.", exampleTarget: "installed", args: ["--disable-update-check", "--no-ansi", "--no-interaction", "--version"], targetPattern: "^installed$" },
    },
  },
  {
    id: "git", name: "Git", description: "Inspect a local Git repository without changing it.", enabled: true,
    aliases: ["git"], triggers: ["git status", "current branch", "git remotes", "git log"], type: "adapter", adapter: "git", timeoutMs: 10_000, maxOutputBytes: 262_144, allowPrivateNetwork: false,
    actions: {
      status: { mode: "read", inputType: "path", args: ["-C", "{target}", "status", "--short", "--branch"], targetPattern: "^/[^\\0]+$" },
      branch: { mode: "read", inputType: "path", args: ["-C", "{target}", "branch", "--show-current"], targetPattern: "^/[^\\0]+$" },
      root: { mode: "read", inputType: "path", args: ["-C", "{target}", "rev-parse", "--show-toplevel"], targetPattern: "^/[^\\0]+$" },
      remotes: { mode: "read", inputType: "path", args: ["-C", "{target}", "remote", "-v"], targetPattern: "^/[^\\0]+$" },
      log: { mode: "read", inputType: "path", args: ["-C", "{target}", "log", "-10", "--oneline", "--decorate"], targetPattern: "^/[^\\0]+$" },
    },
  },
  {
    id: "webpage", name: "Webpage reader", description: "Fetch readable text from a public HTTP or HTTPS page with strict size and network limits.", enabled: true,
    aliases: ["webpage", "website", "url reader"], triggers: ["read webpage", "fetch url", "read website"], type: "http", adapter: "webpage", timeoutMs: 10_000, maxOutputBytes: 262_144, allowPrivateNetwork: false,
    actions: { read: { mode: "read", inputType: "url", args: ["GET", "{target}"], targetPattern: "^https?://" } },
  },
  {
    id: "github_pr", name: "GitHub PR Evidence", description: "Inspect exact pull request state, diffs, checks, unresolved review threads and package-chain evidence without modifying GitHub.", enabled: true,
    aliases: ["github pr evidence", "pr evidence", "pull request evidence"], triggers: ["inspect pr", "pr checks", "review threads", "package chain"], type: "adapter", adapter: "github_pr", timeoutMs: 60_000, maxOutputBytes: 1_000_000, allowPrivateNetwork: false,
    actions: {
      inspect: { mode: "read", inputType: "string", description: "Read exact PR metadata including head SHA, files, commits, reviews and current check state.", exampleTarget: "https://github.com/example-org/sample-storefront/pull/42", args: ["pr", "view", "{target}", "--json", githubPrViewFields], targetPattern: githubPrTargetPattern },
      diff: { mode: "read", inputType: "string", description: "Read the complete pull request diff without changing the checkout.", exampleTarget: "https://github.com/example-org/sample-storefront/pull/42", args: ["pr", "diff", "{target}", "--patch"], targetPattern: githubPrTargetPattern },
      checks: { mode: "read", inputType: "string", description: "Read current CI checks, states, workflows and links.", exampleTarget: "https://github.com/example-org/sample-storefront/pull/42", args: ["pr", "checks", "{target}", "--json", "name,state,bucket,workflow,link,description,startedAt,completedAt"], targetPattern: githubPrTargetPattern },
      threads: { mode: "read", inputType: "string", description: "Read unresolved review threads with file, line, author, comment and URL evidence.", exampleTarget: "https://github.com/example-org/sample-storefront/pull/42", args: ["pr", "view", "{target}", "--json", "number,url"], targetPattern: githubPrTargetPattern },
      package_chain: { mode: "read", inputType: "string", description: "Identify dependency manifests, lockfile changes, pin evidence and linked package pull requests.", exampleTarget: "https://github.com/example-org/sample-storefront/pull/42", args: ["pr", "view", "{target}", "--json", githubPrViewFields], targetPattern: githubPrTargetPattern },
    },
  },
];

function fingerprint(tool: ToolDefinition): string {
  const canonical = toolDefinitionSchema.parse(tool);
  return createHash("sha256").update(JSON.stringify({ ...canonical, enabled: false })).digest("hex");
}

function privateAddress(address: string): boolean {
  if (address === "::1" || address === "0.0.0.0") return true;
  if (isIP(address) === 4) {
    const [a, b] = address.split(".").map(Number);
    return a === 10 || a === 127 || a === 0 || (a === 169 && b === 254) || (a === 172 && (b ?? 0) >= 16 && (b ?? 0) <= 31) || (a === 192 && b === 168);
  }
  const lower = address.toLowerCase();
  return lower.startsWith("fc") || lower.startsWith("fd") || lower.startsWith("fe80:") || lower === "::";
}

const STOKER_VAGRANT_DIRECTORY = resolve(homedir(), "vagrant-stack");
const STOKER_MACHINE = "stack";
const STOKER_EXECUTABLE = "/usr/local/bin/stoker";
const STOKER_TABLE_HEADERS: Record<string, string[]> = {
  list: ["Handle", "Machine", "Env", "Alias", "Branch", "FPM", "Status", "HTTPS", "Auth", "Updated", "Refreshed"],
  local: ["Handle", "Machine", "Env", "Alias", "Branch", "FPM", "Status", "HTTPS", "Auth", "Updated", "Refreshed"],
  sites: ["Name", "Handle", "Vcs Type", "Vcs Path", "Created"],
  domains: ["Name", "Status", "Offsite", "Dme Id", "Created"],
  servers: ["Hostname", "Tools Version", "Allocate Base Ip"],
  users: ["Name", "Email", "Status", "Id", "Created"],
  jobs: ["Description", "User", "Machine", "Status", "Updated"],
  records: ["Type", "Name", "Value", "Priority", "Weight", "Port", "Ttl", "Status", "Dme Id"],
  associations: ["Fqdn", "Primary", "Offsite", "Is Default"],
  deployment_groups: ["Alias", "Site Handle", "Created"],
};

function quoteGuestArgument(value: string): string { return `'${value.replaceAll("'", "'\"'\"'")}'`; }
function stripAnsi(value: string): string { return value.replace(/\u001b\[[0-9;]*m/g, ""); }

export function parseStokerTable(input: string, expectedHeaders: string[]): Array<Record<string, string>> {
  if (/\bNo results found\b/i.test(stripAnsi(input))) return [];
  const border = /^\+(?:[-=]+\+)+$/;
  const lines = stripAnsi(input).replaceAll("\r\n", "\n").split("\n").map((line) => line.trimEnd());
  const splitRow = (line: string) => line.trim().slice(1, -1).split("|").map((cell) => cell.trim());
  const headerIndex = lines.findIndex((line, index) => line.trim().startsWith("|") && index > 0 && border.test(lines[index - 1]?.trim() ?? ""));
  if (headerIndex < 0) throw new Error("Stoker output did not contain a readable table.");
  const headers = splitRow(lines[headerIndex]!);
  const missing = expectedHeaders.filter((header) => !headers.includes(header));
  const unexpected = headers.filter((header) => !expectedHeaders.includes(header));
  if (missing.length || unexpected.length || new Set(headers).size !== headers.length) throw new Error("Stoker returned an unexpected table shape.");
  const dataStart = lines.findIndex((line, index) => index > headerIndex && border.test(line.trim()));
  if (dataStart < 0) throw new Error("Stoker output did not contain a table separator.");
  const rows: Array<Record<string, string>> = [];
  for (const line of lines.slice(dataStart + 1)) {
    const trimmed = line.trim();
    if (border.test(trimmed)) break;
    if (!trimmed.startsWith("|") || !trimmed.endsWith("|")) continue;
    const values = splitRow(trimmed);
    if (values.length !== headers.length) throw new Error("Stoker returned a malformed table row.");
    rows.push(Object.fromEntries(headers.map((header, index) => [header, values[index] ?? ""])));
  }
  const total = stripAnsi(input).match(/Total\s+(\d+)\s+records?/i)?.[1];
  if (total !== undefined && Number(total) !== rows.length) throw new Error("Stoker returned an incomplete table.");
  return rows;
}

function stokerChildEnvironment(): NodeJS.ProcessEnv {
  const allowed = ["HOME", "LOGNAME", "PATH", "SHELL", "SSH_AUTH_SOCK", "SSL_CERT_DIR", "SSL_CERT_FILE", "TEMP", "TMP", "TMPDIR", "USER", "VAGRANT_CHECKPOINT_DISABLE", "VAGRANT_DEFAULT_PROVIDER", "VAGRANT_HOME", "VAGRANT_LOG", "VAGRANT_NO_COLOR", "VAGRANT_PREFERRED_PROVIDERS"];
  const environment: NodeJS.ProcessEnv = {};
  for (const name of allowed) if (process.env[name] !== undefined) environment[name] = process.env[name];
  return { ...environment, NO_COLOR: "1", LC_ALL: "C", LANG: "C" };
}

function githubChildEnvironment(): NodeJS.ProcessEnv {
  const allowed = ["GH_CONFIG_DIR", "GH_ENTERPRISE_TOKEN", "GH_HOST", "GH_TOKEN", "GITHUB_ENTERPRISE_TOKEN", "GITHUB_TOKEN", "HOME", "PATH", "XDG_CONFIG_HOME"];
  const environment: NodeJS.ProcessEnv = {};
  for (const name of allowed) if (process.env[name] !== undefined) environment[name] = process.env[name];
  return { ...environment, GH_PROMPT_DISABLED: "1", NO_COLOR: "1", LC_ALL: "C", LANG: "C" };
}

interface ToolExecution { command: string; args: string[]; cwd?: string; env?: NodeJS.ProcessEnv }

interface GitHubPrIdentity { owner: string; repository: string; number: number; url: string }

const githubReviewThreadsQuery = "query($owner:String!,$repository:String!,$number:Int!,$endCursor:String){repository(owner:$owner,name:$repository){pullRequest(number:$number){reviewThreads(first:100,after:$endCursor){nodes{id,isResolved,isOutdated,path,line,comments(first:100){nodes{author{login}body,url,createdAt}}}pageInfo{hasNextPage,endCursor}}}}}";
const dependencyFilePattern = /(^|\/)(?:composer\.(?:json|lock)|package\.json|package-lock\.json|pnpm-lock\.yaml|yarn\.lock|Gemfile(?:\.lock)?|requirements(?:[-_.][^/]*)?\.txt|pyproject\.toml|poetry\.lock|go\.(?:mod|sum)|Cargo\.(?:toml|lock)|pom\.xml|build\.gradle(?:\.kts)?|gradle\.lockfile)$/i;

function compact(value: unknown, limit = 500): string {
  const text = String(value ?? "").replace(/\s+/g, " ").trim();
  return text.length > limit ? `${text.slice(0, limit - 1)}…` : text;
}

function normalizeGitHubPrTarget(target: string): string {
  const clean = target.trim();
  const shorthand = /^([a-zA-Z0-9_.-]+)\/([a-zA-Z0-9_.-]+)#([1-9][0-9]*)$/.exec(clean);
  if (shorthand) return `https://github.com/${shorthand[1]}/${shorthand[2]}/pull/${shorthand[3]}`;
  return clean.startsWith("#") ? clean.slice(1) : clean;
}

function githubPrIdentity(value: unknown): GitHubPrIdentity {
  const view = value as { number?: unknown; url?: unknown };
  const match = /^https:\/\/github\.com\/([^/]+)\/([^/]+)\/pull\/([1-9][0-9]*)$/.exec(String(view?.url ?? ""));
  if (!match || Number(view?.number) !== Number(match[3])) throw new Error("GitHub returned an unexpected pull request identity.");
  return { owner: match[1]!, repository: match[2]!, number: Number(match[3]), url: String(view.url) };
}

function parseJsonOutput(result: ToolFixtureResult, label: string): any {
  if ((result.exitCode ?? 1) !== 0 && !result.stdout) throw new Error(`${label} failed with exit code ${result.exitCode ?? 1}. ${result.stderr ?? ""}`.trim());
  try { return JSON.parse(result.stdout); } catch { throw new Error(`${label} returned malformed JSON.`); }
}

export function formatGitHubPrInspection(view: any): string {
  const identity = githubPrIdentity(view);
  const files = Array.isArray(view.files) ? view.files : [];
  const commits = Array.isArray(view.commits) ? view.commits : [];
  const reviews = Array.isArray(view.reviews) ? view.reviews : [];
  const checks = Array.isArray(view.statusCheckRollup) ? view.statusCheckRollup : [];
  const lines = [
    `GitHub PR evidence`,
    `${identity.owner}/${identity.repository}#${identity.number} — ${compact(view.title)}`,
    `URL: ${identity.url}`,
    `State: ${view.state ?? "unknown"}${view.isDraft ? " · draft" : ""}`,
    `Head: ${view.headRefName ?? "unknown"} @ ${view.headRefOid ?? "unknown"}`,
    `Base: ${view.baseRefName ?? "unknown"}`,
    `Author: ${view.author?.login ?? "unknown"}`,
    `Review decision: ${view.reviewDecision || "none"}`,
    `Merge state: ${view.mergeStateStatus || "unknown"} · ${view.mergeable || "unknown"}`,
    `Changed files: ${view.changedFiles ?? files.length} · +${view.additions ?? 0} -${view.deletions ?? 0}`,
    `Updated: ${view.updatedAt ?? "unknown"}`,
    "",
    `Files (${files.length})`,
    ...(files.slice(0, 100).map((file: any) => `- ${file.path} · +${file.additions ?? 0} -${file.deletions ?? 0}`)),
    ...(files.length > 100 ? [`- … ${files.length - 100} additional files`] : []),
    "",
    `Commits (${commits.length})`,
    ...commits.slice(0, 50).map((commit: any) => `- ${commit.oid ?? "unknown"} · ${compact(commit.messageHeadline ?? commit.messageBody)}`),
    ...(commits.length > 50 ? [`- … ${commits.length - 50} additional commits`] : []),
    "",
    `Reviews (${reviews.length})`,
    ...reviews.slice(0, 50).map((review: any) => `- ${review.author?.login ?? "unknown"} · ${review.state ?? "unknown"}${review.body ? ` · ${compact(review.body, 240)}` : ""}`),
    "",
    `Checks (${checks.length})`,
    ...checks.slice(0, 100).map((check: any) => `- ${check.name ?? check.context ?? "unnamed"} · ${check.state ?? check.conclusion ?? "unknown"}`),
  ];
  return lines.join("\n").trim();
}

export function formatGitHubPrChecks(value: unknown): { text: string; records: Array<Record<string, string>> } {
  const checks = Array.isArray(value) ? value : [];
  const records = checks.map((check: any) => ({ name: String(check.name ?? "unnamed"), state: String(check.state ?? "unknown"), bucket: String(check.bucket ?? "unknown"), workflow: String(check.workflow ?? ""), link: String(check.link ?? ""), description: compact(check.description, 300) }));
  return { text: [`PR checks (${records.length})`, ...records.map((check) => `- ${check.name} · ${check.state} · ${check.bucket}${check.workflow ? ` · ${check.workflow}` : ""}${check.link ? `\n  ${check.link}` : ""}`)].join("\n"), records };
}

export function formatGitHubReviewThreads(value: unknown): { text: string; records: Array<Record<string, string>> } {
  const pages = Array.isArray(value) ? value : [value];
  const threads = pages.flatMap((page: any) => page?.data?.repository?.pullRequest?.reviewThreads?.nodes ?? []);
  const unresolved = threads.filter((thread: any) => thread?.isResolved !== true);
  const records = unresolved.map((thread: any) => {
    const comments = Array.isArray(thread?.comments?.nodes) ? thread.comments.nodes : [];
    const latest = comments.at(-1) ?? {};
    return { path: String(thread?.path ?? "unknown"), line: String(thread?.line ?? ""), author: String(latest?.author?.login ?? "unknown"), body: compact(latest?.body, 500), url: String(latest?.url ?? ""), outdated: String(Boolean(thread?.isOutdated)), comments: String(comments.length) };
  });
  return {
    text: [`Review threads`, `Total: ${threads.length} · unresolved: ${unresolved.length} · resolved: ${threads.length - unresolved.length}`, ...records.map((thread) => `- ${thread.path}${thread.line ? `:${thread.line}` : ""} · ${thread.author} · ${thread.outdated === "true" ? "outdated" : "current"} · ${thread.comments} comment(s)\n  ${thread.body || "No comment body."}${thread.url ? `\n  ${thread.url}` : ""}`)].join("\n"),
    records,
  };
}

function dependencyDiffEvidence(diff: string, dependencyFiles: string[]): string[] {
  const wanted = new Set(dependencyFiles);
  return diff.split(/(?=^diff --git )/m).flatMap((section) => {
    const match = /^diff --git a\/(.+?) b\/(.+)$/m.exec(section);
    const path = match?.[2];
    if (!path || !wanted.has(path)) return [];
    const changes = section.split("\n").filter((line) => /^[+-]/.test(line) && !/^(?:---|\+\+\+)/.test(line)).slice(0, 40);
    return [`${path}\n${changes.join("\n") || "No textual pin changes were returned."}`];
  });
}

function githubPullRequestUrls(view: any, diff: string): string[] {
  const identity = githubPrIdentity(view);
  const ownUrl = identity.url.toLowerCase();
  return [...new Set(`${JSON.stringify(view)}\n${diff}`.match(/https:\/\/github\.com\/[a-zA-Z0-9_.-]+\/[a-zA-Z0-9_.-]+\/pull\/[1-9][0-9]*/g) ?? [])].filter((url) => url.toLowerCase() !== ownUrl);
}

export function formatGitHubPackageChain(view: any, diff: string, verifiedPullRequests?: string[]): { text: string; records: Array<Record<string, string>> } {
  const identity = githubPrIdentity(view);
  const files: string[] = (Array.isArray(view.files) ? view.files : []).map((file: any) => String(file.path ?? "")).filter(Boolean);
  const dependencyFiles: string[] = files.filter((path) => dependencyFilePattern.test(path));
  const linkedPullRequests = verifiedPullRequests ?? githubPullRequestUrls(view, diff);
  const evidence = dependencyDiffEvidence(diff, dependencyFiles);
  const records = dependencyFiles.map((path) => ({ type: "dependency_file", value: path })).concat(linkedPullRequests.map((url) => ({ type: "linked_pull_request", value: url })));
  return {
    text: [
      `Package chain evidence for ${identity.owner}/${identity.repository}#${identity.number}`,
      `Dependency files (${dependencyFiles.length})`,
      ...(dependencyFiles.length ? dependencyFiles.map((path) => `- ${path}`) : ["- None detected"]),
      "",
      `Linked pull requests (${linkedPullRequests.length})`,
      ...(linkedPullRequests.length ? linkedPullRequests.map((url) => `- ${url}`) : ["- None detected in PR metadata or diff"]),
      ...(evidence.length ? ["", "Dependency change evidence", ...evidence] : []),
    ].join("\n"),
    records,
  };
}

export class ToolRegistryService {
  readonly filename: string;
  readonly mode: ToolRunner["mode"];

  constructor(configDirectory: string, private readonly runner: ToolRunner, private readonly usage: UsageStore, private readonly fetchImpl: typeof fetch = fetch) {
    this.filename = resolve(configDirectory, "tools.json");
    this.mode = runner.mode;
    if (!this.readStored()) this.writeStored([]);
  }

  list(): ToolRecord[] {
    const stored = this.readStored() ?? [];
    const overrides = new Map(stored.map((tool) => [tool.id, tool]));
    const records = builtInTools.map((tool) => { const override = overrides.get(tool.id); if (override) overrides.delete(tool.id); return this.record(override ?? tool, "built-in", !override); });
    return [...records, ...[...overrides.values()].map((tool) => this.record(tool, "manual", false))];
  }

  get(id: string): ToolRecord | undefined { return this.list().find((tool) => tool.id === id); }
  validate(input: unknown) { return toolDefinitionSchema.safeParse(input); }

  save(input: unknown): ToolRecord {
    const parsed = toolDefinitionSchema.parse(input);
    const stored = this.readStored() ?? [];
    const index = stored.findIndex(({ id }) => id === parsed.id);
    const previous = index >= 0 ? stored[index] : undefined;
    const unchanged = previous?.testedFingerprint === fingerprint(parsed);
    const tool: StoredTool = { ...parsed, enabled: index < 0 ? false : parsed.enabled && this.isSupported(parsed) && Boolean(unchanged), source: "manual", testedAt: unchanged ? previous?.testedAt : undefined, testedFingerprint: unchanged ? previous?.testedFingerprint : undefined };
    if (index >= 0) stored[index] = tool; else stored.push(tool);
    this.writeStored(stored);
    return this.get(tool.id)!;
  }

  remove(id: string): void {
    const stored = this.readStored() ?? [];
    const next = stored.filter((tool) => tool.id !== id);
    if (next.length === stored.length) throw new Error("Only saved tool registrations can be removed or reset.");
    this.writeStored(next);
  }

  setEnabled(id: string, enabled: boolean): ToolRecord {
    const tool = this.get(id);
    if (!tool) throw new Error("Tool not found.");
    if (enabled && (!tool.supported || !tool.tested)) throw new Error("This tool cannot be enabled until its adapter is supported and its saved definition passes a mock test.");
    const stored = this.readStored() ?? [];
    const index = stored.findIndex((item) => item.id === id);
    const saved: StoredTool = { ...tool, enabled, source: "manual", testedAt: tool.testedAt, testedFingerprint: fingerprint(tool) };
    if (index >= 0) stored[index] = saved; else stored.push(saved);
    this.writeStored(stored);
    return this.get(id)!;
  }

  test(input: unknown, actionName: string, target: string) {
    const tool = toolDefinitionSchema.parse(input);
    const action = tool.actions[actionName];
    if (!action) return { passed: false, message: "Action not found." };
    if (!new RegExp(action.targetPattern).test(target)) return { passed: false, message: "Target does not match the configured validation pattern." };
    const supported = this.isSupported(tool);
    const execution = supported ? this.executionFor(tool, actionName, target) : undefined;
    return { passed: supported, message: supported ? "Schema, safety policy and mock execution contract passed." : "Configuration is valid, but the named adapter is not implemented.", action: execution ? { command: execution.command, args: execution.args, cwd: execution.cwd, shell: false, mode: action.mode, timeoutMs: tool.timeoutMs, maxOutputBytes: tool.maxOutputBytes } : undefined };
  }

  testSaved(id: string, actionName: string, target: string) {
    const tool = this.get(id);
    if (!tool) throw new Error("Tool not found.");
    const result = this.test(tool, actionName, target);
    if (result.passed) {
      const stored = this.readStored() ?? [];
      const index = stored.findIndex((item) => item.id === id);
      if (index >= 0) { stored[index] = { ...stored[index]!, testedAt: new Date().toISOString(), testedFingerprint: fingerprint(tool) }; this.writeStored(stored); }
    }
    return result;
  }

  resolveRequest(id: string, text: string, fallbackTarget: string): { action: string; target: string } {
    const tool = this.get(id);
    if (!tool) throw new Error("Tool not found.");
    const action = Object.keys(tool.actions).find((candidate) => new RegExp(`\\b${candidate.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\b`, "i").test(text)) ?? Object.keys(tool.actions)[0]!;
    if (tool.adapter === "webpage") return { action, target: text.match(/https?:\/\/[^\s]+/i)?.[0]?.replace(/[),.;]+$/, "") ?? "" };
    if (tool.adapter === "git") return { action, target: text.match(/(?:at|in)\s+["']?(\/[^"'\n]+)["']?/i)?.[1]?.trim() ?? process.cwd() };
    if (tool.adapter === "stoker") return this.resolveStokerRequest(text, fallbackTarget);
    if (tool.adapter === "github_pr") {
      const requestedAction = /package[\s_-]+chain/i.test(text) ? "package_chain"
        : /\bthreads?\b/i.test(text) ? "threads"
          : /\bchecks?|ci\b/i.test(text) ? "checks"
            : /\bdiff\b/i.test(text) ? "diff"
              : "inspect";
      const target = text.match(/https:\/\/github\.com\/[a-zA-Z0-9_.-]+\/[a-zA-Z0-9_.-]+\/pull\/[1-9][0-9]*/i)?.[0]
        ?? text.match(/\b[a-zA-Z0-9_.-]+\/[a-zA-Z0-9_.-]+#[1-9][0-9]*\b/)?.[0]
        ?? /\b(?:pr|pull request)\s*#?([1-9][0-9]*)\b/i.exec(text)?.[1]
        ?? "";
      return { action: requestedAction, target };
    }
    const afterAction = new RegExp(`\\b${action}\\b\\s+(?:the\\s+)?([a-zA-Z0-9._-]+)`, "i").exec(text)?.[1];
    return { action, target: afterAction?.replace(/[.,;:]+$/, "") ?? fallbackTarget };
  }

  async run(id: string, actionName: string, target: string, approved = false): Promise<ToolFixtureResult> {
    const tool = this.get(id);
    if (!tool || !tool.enabled) throw new Error("Tool is not enabled.");
    if (!this.isSupported(tool)) throw new Error("Tool adapter contract is not supported.");
    const action = tool.actions[actionName];
    if (!action) throw new Error("Tool action not found.");
    if (!new RegExp(action.targetPattern).test(target)) throw new Error("Tool input failed validation.");
    if (action.mode !== "read" && !approved) throw new Error("Write and dangerous tool actions require explicit approval.");
    let result: ToolFixtureResult;
    if (tool.adapter === "github_pr") result = await this.runGitHubPr(tool, actionName, target);
    else if (tool.adapter === "stoker" && this.mode === "fixture") { const delegated = await this.runner.run(tool.id, actionName, target); if (!delegated) throw new Error("The configured tool returned no result."); result = delegated; }
    else if (tool.adapter === "webpage") result = await this.readWebpage(tool, actionName, target);
    else result = await this.runCli(tool, actionName, target);
    if (tool.adapter === "stoker" && this.mode === "live") result = this.normalizeStokerResult(result);
    this.usage.record("tool", tool.id);
    return result;
  }

  private isSupported(tool: ToolDefinition): boolean {
    if (tool.adapter === "stoker" || tool.adapter === "github_pr") {
      const canonical = builtInTools.find(({ adapter }) => adapter === tool.adapter)!;
      return tool.type === "adapter" && JSON.stringify(tool.actions) === JSON.stringify(canonical.actions);
    }
    return tool.type === "cli" || tool.adapter === "git" || tool.adapter === "webpage";
  }

  private record(tool: StoredTool | ToolDefinition, source: ToolRecord["source"], builtIn: boolean): ToolRecord {
    const testedAt = "testedAt" in tool ? tool.testedAt : undefined;
    const tested = builtIn || ("testedFingerprint" in tool && tool.testedFingerprint === fingerprint(tool));
    return { ...toolDefinitionSchema.parse(tool), source, overridden: source === "built-in" && !builtIn, supported: this.isSupported(tool), tested, testedAt, usage: this.usage.get("tool", tool.id) };
  }

  private async runCli(tool: ToolDefinition, actionName: string, target: string): Promise<ToolFixtureResult> {
    if (tool.adapter === "stoker" && (!existsSync(STOKER_VAGRANT_DIRECTORY) || !existsSync(resolve(STOKER_VAGRANT_DIRECTORY, "Vagrantfile")))) throw new Error(`The Stoker Vagrant environment was not found at ${STOKER_VAGRANT_DIRECTORY}.`);
    return this.runExecution(tool, actionName, target, this.executionFor(tool, actionName, target));
  }

  private async runExecution(tool: ToolDefinition, actionName: string, target: string, execution: ToolExecution): Promise<ToolFixtureResult> {
    const { command, args, cwd, env } = execution;
    const started = performance.now();
    return await new Promise((resolvePromise, reject) => {
      const child = spawn(command, args, { shell: false, cwd, env: env ?? { PATH: process.env.PATH ?? "/usr/bin:/bin" }, stdio: ["ignore", "pipe", "pipe"] });
      let stdout = Buffer.alloc(0); let stderr = Buffer.alloc(0); let exceeded = false;
      const append = (current: Buffer, chunk: Buffer) => { const next = Buffer.concat([current, chunk]); if (next.length > tool.maxOutputBytes) { exceeded = true; child.kill("SIGTERM"); return next.subarray(0, tool.maxOutputBytes); } return next; };
      child.stdout.on("data", (chunk: Buffer) => { stdout = append(stdout, chunk); }); child.stderr.on("data", (chunk: Buffer) => { stderr = append(stderr, chunk); });
      const timeout = setTimeout(() => child.kill("SIGTERM"), tool.timeoutMs);
      child.once("error", (error) => { clearTimeout(timeout); reject(new Error(`Tool executable could not start: ${error.message}`)); });
      child.once("close", (code, signal) => { clearTimeout(timeout); if (exceeded) { reject(new Error("Tool output exceeded the configured byte limit.")); return; } if (signal) { reject(new Error("Tool execution exceeded its timeout or was terminated.")); return; } resolvePromise({ tool: tool.id, action: actionName, target, stdout: stdout.toString("utf8").trim(), stderr: stderr.toString("utf8").trim(), exitCode: code ?? 1, durationMs: Math.round(performance.now() - started), command, args, shell: false }); });
    });
  }

  private executionFor(tool: ToolDefinition, actionName: string, target: string): ToolExecution {
    const action = tool.actions[actionName];
    if (!action) throw new Error("Tool action not found.");
    const executableTarget = tool.adapter === "github_pr" ? normalizeGitHubPrTarget(target) : target;
    const actionArgs = action.args.map((part) => part.replaceAll("{target}", executableTarget));
    if (tool.adapter === "stoker") {
      const guest = [STOKER_EXECUTABLE, ...actionArgs].map(quoteGuestArgument).join(" ");
      return { command: "vagrant", args: ["ssh", STOKER_MACHINE, "--no-tty", "-c", `exec env HOME='/home/vagrant' ${guest}`], cwd: STOKER_VAGRANT_DIRECTORY, env: stokerChildEnvironment() };
    }
    if (tool.adapter === "github_pr") return { command: "gh", args: actionArgs, env: githubChildEnvironment() };
    const command = tool.command ?? (tool.adapter === "git" ? "git" : tool.adapter === "github_pr" ? "gh" : undefined);
    if (!command) throw new Error("No executable is configured.");
    return { command, args: actionArgs };
  }

  private async runGitHubPr(tool: ToolDefinition, actionName: string, target: string): Promise<ToolFixtureResult> {
    if (this.mode === "fixture") return this.fixtureGitHubPr(tool, actionName, target);
    const primary = await this.runExecution(tool, actionName, target, this.executionFor(tool, actionName, target));
    if (actionName === "diff") {
      this.requireGitHubSuccess(primary, "GitHub PR diff");
      return primary;
    }
    if (actionName === "checks") {
      const normalized = formatGitHubPrChecks(parseJsonOutput(primary, "GitHub PR checks"));
      return { ...primary, stdout: normalized.text, rawStdout: primary.stdout, records: normalized.records };
    }
    const view = parseJsonOutput(primary, "GitHub PR lookup");
    if (actionName === "inspect") return { ...primary, stdout: formatGitHubPrInspection(view), rawStdout: primary.stdout };
    const identity = githubPrIdentity(view);
    if (actionName === "threads") {
      const execution: ToolExecution = {
        command: "gh",
        args: ["api", "graphql", "--paginate", "--slurp", "-f", `query=${githubReviewThreadsQuery}`, "-F", `owner=${identity.owner}`, "-F", `repository=${identity.repository}`, "-F", `number=${identity.number}`],
        env: githubChildEnvironment(),
      };
      const result = await this.runExecution(tool, actionName, target, execution);
      const normalized = formatGitHubReviewThreads(parseJsonOutput(result, "GitHub review threads"));
      return { ...result, stdout: normalized.text, rawStdout: result.stdout, records: normalized.records, sourceUrl: identity.url };
    }
    if (actionName === "package_chain") {
      const diffExecution: ToolExecution = { command: "gh", args: ["pr", "diff", normalizeGitHubPrTarget(target), "--patch"], env: githubChildEnvironment() };
      const diffResult = await this.runExecution(tool, actionName, target, diffExecution);
      this.requireGitHubSuccess(diffResult, "GitHub PR diff");
      const verifiedPullRequests: string[] = [];
      for (const url of githubPullRequestUrls(view, diffResult.stdout).slice(0, 20)) {
        const linked = await this.runExecution(tool, actionName, target, { command: "gh", args: ["pr", "view", url, "--json", "number,url"], env: githubChildEnvironment() });
        if ((linked.exitCode ?? 1) !== 0) continue;
        try { verifiedPullRequests.push(githubPrIdentity(parseJsonOutput(linked, "Linked GitHub PR lookup")).url); } catch { /* PR-like text is not durable evidence unless GitHub resolves it. */ }
      }
      const normalized = formatGitHubPackageChain(view, diffResult.stdout, verifiedPullRequests);
      return { ...primary, stdout: normalized.text, rawStdout: `${primary.stdout}\n${diffResult.stdout}`, records: normalized.records, sourceUrl: identity.url };
    }
    throw new Error("GitHub PR action is not implemented.");
  }

  private fixtureGitHubPr(tool: ToolDefinition, actionName: string, target: string): ToolFixtureResult {
    const view = {
      number: fixturePullRequest.number, title: fixturePullRequest.title, state: fixturePullRequest.state.toUpperCase(), url: `https://github.com/${fixturePullRequest.owner}/${fixturePullRequest.repository}/pull/${fixturePullRequest.number}`,
      isDraft: false, author: { login: fixturePullRequest.author }, baseRefName: fixturePullRequest.base, headRefName: fixturePullRequest.head, headRefOid: "42abc000fixture", reviewDecision: "REVIEW_REQUIRED", mergeStateStatus: "BLOCKED", mergeable: "MERGEABLE",
      changedFiles: fixturePullRequest.files.length, additions: 12, deletions: 3, files: fixturePullRequest.files.map(({ path }) => ({ path, additions: 12, deletions: 3 })), commits: [{ oid: "42abc000fixture", messageHeadline: fixturePullRequest.title }],
      reviews: (fixturePullRequest.reviews ?? []).map((review) => ({ author: { login: review.author }, state: review.state, body: review.body })), comments: fixturePullRequest.issueComments ?? [], statusCheckRollup: [{ name: "fixture-tests", state: "SUCCESS" }], body: fixturePullRequest.body, updatedAt: fixturePullRequest.updatedAt,
    };
    const execution = this.executionFor(tool, actionName, target);
    const base = { tool: tool.id, action: actionName, target, stderr: "", exitCode: 0, durationMs: 0, command: execution.command, args: execution.args, shell: false as const, sourceUrl: view.url };
    if (actionName === "inspect") return { ...base, stdout: formatGitHubPrInspection(view), rawStdout: JSON.stringify(view) };
    if (actionName === "diff") return { ...base, stdout: fixturePullRequest.files.map((file) => `diff --git a/${file.path} b/${file.path}\n--- a/${file.path}\n+++ b/${file.path}\n+${file.patch}`).join("\n") };
    if (actionName === "checks") {
      const normalized = formatGitHubPrChecks([{ name: "fixture-tests", state: "SUCCESS", bucket: "pass", workflow: "Fixture CI", link: `${view.url}/checks`, description: "Synthetic fixture check" }]);
      return { ...base, stdout: normalized.text, rawStdout: JSON.stringify(normalized.records), records: normalized.records };
    }
    if (actionName === "threads") {
      const payload = { data: { repository: { pullRequest: { reviewThreads: { nodes: fixturePullRequest.reviewComments.map((comment) => ({ isResolved: false, isOutdated: false, path: comment.path, line: comment.line, comments: { nodes: [{ author: { login: comment.author }, body: comment.body, url: `${view.url}#discussion_r_fixture`, createdAt: view.updatedAt }] } })) } } } } };
      const normalized = formatGitHubReviewThreads(payload);
      return { ...base, stdout: normalized.text, rawStdout: JSON.stringify(payload), records: normalized.records };
    }
    if (actionName === "package_chain") {
      const diff = fixturePullRequest.files.map((file) => `diff --git a/${file.path} b/${file.path}\n+${file.patch}`).join("\n");
      const normalized = formatGitHubPackageChain(view, diff);
      return { ...base, stdout: normalized.text, rawStdout: `${JSON.stringify(view)}\n${diff}`, records: normalized.records };
    }
    throw new Error("GitHub PR action is not implemented.");
  }

  private requireGitHubSuccess(result: ToolFixtureResult, label: string): void {
    if ((result.exitCode ?? 1) !== 0) throw new Error(`${label} failed with exit code ${result.exitCode ?? 1}. ${result.stderr || result.stdout}`.trim());
  }

  private resolveStokerRequest(text: string, fallbackTarget: string): { action: string; target: string } {
    const lower = text.toLowerCase();
    const action = /\b(?:commands?|capabilities)\b/.test(lower) ? "commands"
      : /\bversion\b/.test(lower) ? "version"
        : /\bdeployment\s+groups?\b/.test(lower) ? "deployment_groups"
          : /\b(?:site\s+associations?|associations?)\b/.test(lower) ? "associations"
            : /\b(?:dns\s+records?|records?)\b/.test(lower) ? "records"
              : /\bjobs?\b/.test(lower) ? "jobs"
                : /\busers?\b/.test(lower) ? "users"
                  : /\bservers?\b/.test(lower) ? "servers"
                    : /\bdomains?\b/.test(lower) ? "domains"
                      : /\blocal\s+deployments?\b/.test(lower) ? "local"
                        : /\bsites?\b/.test(lower) && !/\b(?:staging|deployments?)\b/.test(lower) ? "sites"
                          : "list";
    if (["sites", "domains", "servers", "users"].includes(action)) return { action, target: "all" };
    if (["commands", "version"].includes(action)) return { action, target: "installed" };
    const explicitTarget = [
      /\b(?:for|of|on|from)\s+([a-zA-Z0-9._-]+)(?=\s+(?:using|with|via)\s+stoker\b|[?.!,;:]|$)/i,
      /\blist\s+([a-zA-Z0-9._-]+)\s+(?:staging|local)\s+(?:sites?|deployments?)\b/i,
      /\b([a-zA-Z0-9._-]+)\s+(?:staging|local)\s+(?:sites?|deployments?)\b/i,
    ].map((pattern) => pattern.exec(text)?.[1]?.replace(/[.,;:]+$/, "")).find(Boolean);
    const afterResource = action === "jobs" ? /\bjobs?\b(?:\s+(?:for|on|from))?\s+([a-zA-Z0-9._-]+)/i
      : action === "records" ? /\b(?:records?|domain)\b(?:\s+(?:for|on|from))?\s+([a-zA-Z0-9.-]+)/i
        : action === "associations" ? /\bassociations?\b(?:\s+(?:for|of|on))?\s+([a-zA-Z0-9._-]+)/i
          : action === "deployment_groups" ? /\bdeployment\s+groups?\b(?:\s+(?:for|of|on))?\s+([a-zA-Z0-9._-]+)/i
            : undefined;
    const target = explicitTarget ?? afterResource?.exec(text)?.[1]?.replace(/[.,;:]+$/, "") ?? fallbackTarget;
    return { action, target };
  }

  private normalizeStokerResult(result: ToolFixtureResult): ToolFixtureResult {
    if ((result.exitCode ?? 1) !== 0) throw new Error(`Stoker exited with code ${result.exitCode ?? 1}. ${result.stderr || result.stdout}`.trim());
    if (result.action === "version") {
      if (!/stoker/i.test(result.stdout)) throw new Error("Stoker returned an unexpected version response.");
      const rawStdout = stripAnsi(result.stdout);
      const version = rawStdout.split("\n").map((line) => line.trim()).findLast((line) => /^stoker\s/i.test(line));
      return { ...result, rawStdout, stdout: version ?? rawStdout };
    }
    if (result.action === "commands") {
      if (!/"commands"\s*:/i.test(result.stdout)) throw new Error("Stoker returned an unexpected command catalog.");
      const rawStdout = stripAnsi(result.stdout);
      const jsonStart = rawStdout.indexOf("{"); const jsonEnd = rawStdout.lastIndexOf("}");
      let commandNames: string[] = [];
      try {
        const catalog = JSON.parse(rawStdout.slice(jsonStart, jsonEnd + 1)) as { commands?: unknown };
        commandNames = Array.isArray(catalog.commands)
          ? catalog.commands.flatMap((command: unknown) => command && typeof command === "object" && typeof (command as Record<string, unknown>).name === "string" && (command as Record<string, unknown>).hidden !== true ? [String((command as Record<string, unknown>).name)] : [])
          : catalog.commands && typeof catalog.commands === "object" ? Object.keys(catalog.commands) : [];
      } catch { throw new Error("Stoker returned malformed command metadata."); }
      return { ...result, rawStdout, stdout: `Installed Stoker command catalog\n${commandNames.length ? commandNames.join("\n") : "Command metadata returned; inspect the retained source snapshot for details."}` };
    }
    const headers = STOKER_TABLE_HEADERS[result.action];
    if (!headers) throw new Error("Stoker action does not have a parser contract.");
    const records = parseStokerTable(result.stdout, headers);
    const sites = ["list", "local"].includes(result.action)
      ? records.flatMap((row) => row.Handle && row.Alias ? [`${row.Handle}-${row.Alias}`.toLowerCase()] : []).filter((value) => /^[a-z0-9][a-z0-9._-]+$/.test(value))
      : result.action === "sites" ? records.flatMap((row) => row.Handle ? [row.Handle] : []) : undefined;
    const lines = records.slice(0, 50).map((row) => Object.entries(row).filter(([, value]) => value).map(([key, value]) => `${key}: ${value}`).join(" · "));
    if (records.length > lines.length) lines.push(`… ${records.length - lines.length} additional records retained in source evidence.`);
    return { ...result, rawStdout: stripAnsi(result.stdout), stdout: `${records.length} ${result.action.replaceAll("_", " ")} record${records.length === 1 ? "" : "s"}\n${lines.join("\n") || "No matching records."}`, records, sites };
  }

  private async readWebpage(tool: ToolDefinition, actionName: string, target: string): Promise<ToolFixtureResult> {
    const url = new URL(target);
    if (!["http:", "https:"].includes(url.protocol) || url.username || url.password) throw new Error("Only credential-free HTTP and HTTPS URLs are allowed.");
    const literalPrivate = url.hostname === "localhost" || (Boolean(isIP(url.hostname)) && privateAddress(url.hostname));
    if (!tool.allowPrivateNetwork && literalPrivate) throw new Error("Private, loopback and link-local webpage targets are blocked.");
    if (this.mode === "fixture") return { tool: tool.id, action: actionName, target, stdout: `Fixture webpage content for ${url.origin}${url.pathname}`, stderr: "", exitCode: 0, durationMs: 0, sourceUrl: url.toString() };
    if (!tool.allowPrivateNetwork) { const addresses = await lookup(url.hostname, { all: true }); if (!addresses.length || addresses.some(({ address }) => privateAddress(address))) throw new Error("Private, loopback and link-local webpage targets are blocked."); }
    const started = performance.now();
    const response = await this.fetchImpl(url, { redirect: "error", signal: AbortSignal.timeout(tool.timeoutMs), headers: { Accept: "text/html,text/plain,application/json;q=0.8", "User-Agent": "Scout-local" } });
    if (!response.ok) throw new Error(`Webpage request failed: ${response.status}.`);
    const type = response.headers.get("content-type")?.split(";")[0]?.trim() ?? "";
    if (!new Set(["text/html", "text/plain", "application/json"]).has(type)) throw new Error(`Unsupported webpage content type: ${type || "unknown"}.`);
    const bytes = new Uint8Array(await response.arrayBuffer()); if (bytes.byteLength > tool.maxOutputBytes) throw new Error("Webpage response exceeded the configured byte limit.");
    let output = new TextDecoder().decode(bytes);
    if (type === "text/html") output = output.replace(/<script[\s\S]*?<\/script>/gi, " ").replace(/<style[\s\S]*?<\/style>/gi, " ").replace(/<[^>]+>/g, " ").replace(/&nbsp;/g, " ").replace(/&amp;/g, "&").replace(/\s+/g, " ").trim();
    return { tool: tool.id, action: actionName, target, stdout: output, stderr: "", exitCode: 0, durationMs: Math.round(performance.now() - started), sourceUrl: url.toString() };
  }

  private readStored(): StoredTool[] | undefined {
    try { return z.array(toolDefinitionSchema.and(z.object({ source: z.literal("manual").optional(), testedAt: z.string().optional(), testedFingerprint: z.string().optional() }))).parse(JSON.parse(readFileSync(this.filename, "utf8"))); }
    catch (error) { if ((error as NodeJS.ErrnoException).code === "ENOENT") return undefined; throw error; }
  }

  private writeStored(tools: StoredTool[]): void { const temporary = `${this.filename}.tmp`; writeFileSync(temporary, `${JSON.stringify(tools, null, 2)}\n`, { mode: 0o600 }); renameSync(temporary, this.filename); }
}
