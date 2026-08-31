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
import type { ToolFixtureResult } from "./fixtures.js";
import type { UsageStat, UsageStore } from "./usage.js";

const toolActionSchema = z.object({
  mode: z.enum(["read", "write", "dangerous"]),
  inputType: z.enum(["string", "slug", "path", "url"]).default("string"),
  description: z.string().trim().min(4).max(300).optional(),
  exampleTarget: z.string().trim().min(1).max(240).optional(),
  args: z.array(z.string().trim().min(1).max(300)).min(1).max(30),
  targetPattern: z.string().trim().min(1).max(500),
});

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

interface ToolExecution { command: string; args: string[]; cwd?: string; env?: NodeJS.ProcessEnv }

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
    if (tool.adapter === "stoker" && this.mode === "fixture") { const delegated = await this.runner.run(tool.id, actionName, target); if (!delegated) throw new Error("The configured tool returned no result."); result = delegated; }
    else if (tool.adapter === "webpage") result = await this.readWebpage(tool, actionName, target);
    else result = await this.runCli(tool, actionName, target);
    if (tool.adapter === "stoker" && this.mode === "live") result = this.normalizeStokerResult(result);
    this.usage.record("tool", tool.id);
    return result;
  }

  private isSupported(tool: ToolDefinition): boolean {
    if (tool.adapter === "stoker") {
      const canonical = builtInTools.find(({ id }) => id === "stoker")!;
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
    const { command, args, cwd, env } = this.executionFor(tool, actionName, target);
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
    const actionArgs = action.args.map((part) => part.replaceAll("{target}", target));
    if (tool.adapter === "stoker") {
      const guest = [STOKER_EXECUTABLE, ...actionArgs].map(quoteGuestArgument).join(" ");
      return { command: "vagrant", args: ["ssh", STOKER_MACHINE, "--no-tty", "-c", `exec env HOME='/home/vagrant' ${guest}`], cwd: STOKER_VAGRANT_DIRECTORY, env: stokerChildEnvironment() };
    }
    const command = tool.command ?? (tool.adapter === "git" ? "git" : undefined);
    if (!command) throw new Error("No executable is configured.");
    return { command, args: actionArgs };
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
    const afterResource = action === "jobs" ? /\bjobs?\b(?:\s+(?:for|on|from))?\s+([a-zA-Z0-9._-]+)/i
      : action === "records" ? /\b(?:records?|domain)\b(?:\s+(?:for|on|from))?\s+([a-zA-Z0-9.-]+)/i
        : action === "associations" ? /\bassociations?\b(?:\s+(?:for|of|on))?\s+([a-zA-Z0-9._-]+)/i
          : action === "deployment_groups" ? /\bdeployment\s+groups?\b(?:\s+(?:for|of|on))?\s+([a-zA-Z0-9._-]+)/i
            : undefined;
    const target = afterResource?.exec(text)?.[1]?.replace(/[.,;:]+$/, "") ?? fallbackTarget;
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
