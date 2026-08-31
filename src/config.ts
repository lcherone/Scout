import { homedir } from "node:os";
import { resolve } from "node:path";
import { mkdirSync } from "node:fs";
import { config as loadDotEnv } from "dotenv";
import { z } from "zod";

export type ScoutMode = "fixture" | "live";

const environmentSchema = z.object({
  JIRA_BASE_URL: z.string().optional(),
  JIRA_EMAIL: z.string().optional(),
  JIRA_API_TOKEN: z.string().optional(),
  GITHUB_TOKEN: z.string().optional(),
  OPENAI_API_KEY: z.string().optional(),
});

export type ScoutPaths = ReturnType<typeof resolveScoutPaths>;

export interface IntegrationStatus {
  jira: boolean;
  github: boolean;
  openai: boolean;
  mcp: boolean;
}

export interface ScoutConfig {
  mode: ScoutMode;
  port: number;
  paths: ScoutPaths;
  integrations: IntegrationStatus;
  credentials: {
    jira?: { baseUrl: string; email: string; token: string };
    github?: { token: string };
    openai?: { token: string };
  };
}

export function resolveScoutPaths(dataRoot = resolve(homedir(), ".scout")) {
  const root = resolve(dataRoot);
  const rules = resolve(root, "rules");

  return {
    root,
    data: resolve(root, "data"),
    database: resolve(root, "data", "scout.sqlite"),
    config: resolve(root, "config"),
    rules,
    ruleScopes: ["global", "projects", "repositories", "intents", "people", "tools"].map(
      (scope) => resolve(rules, scope),
    ),
    cache: resolve(root, "cache"),
    logs: resolve(root, "logs"),
  };
}

export function ensureScoutDirectories(paths: ScoutPaths): void {
  [paths.data, paths.config, paths.cache, paths.logs, ...paths.ruleScopes].forEach((directory) => {
    mkdirSync(directory, { recursive: true });
  });
}

export function readScoutConfig(options: {
  mode?: ScoutMode;
  dataRoot?: string;
  port?: number;
  env?: NodeJS.ProcessEnv;
  loadEnvFile?: boolean;
} = {}): ScoutConfig {
  if (options.loadEnvFile !== false) {
    loadDotEnv({ quiet: true });
  }

  const parsed = environmentSchema.parse(options.env ?? process.env);
  const nonEmpty = (value: string | undefined) => Boolean(value?.trim());
  const jiraConfigured = [parsed.JIRA_BASE_URL, parsed.JIRA_EMAIL, parsed.JIRA_API_TOKEN].every(nonEmpty);

  const config = {
    mode: options.mode ?? "fixture",
    port: options.port ?? 3721,
    paths: resolveScoutPaths(options.dataRoot),
    integrations: {
      jira: jiraConfigured,
      github: nonEmpty(parsed.GITHUB_TOKEN),
      openai: nonEmpty(parsed.OPENAI_API_KEY),
      mcp: true,
    },
  } as ScoutConfig;
  Object.defineProperty(config, "credentials", { enumerable: false, value: {
      jira: jiraConfigured ? { baseUrl: parsed.JIRA_BASE_URL!.replace(/\/$/, ""), email: parsed.JIRA_EMAIL!, token: parsed.JIRA_API_TOKEN! } : undefined,
      github: nonEmpty(parsed.GITHUB_TOKEN) ? { token: parsed.GITHUB_TOKEN! } : undefined,
      openai: nonEmpty(parsed.OPENAI_API_KEY) ? { token: parsed.OPENAI_API_KEY! } : undefined,
  }});
  return config;
}
