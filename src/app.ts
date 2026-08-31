import type Database from "better-sqlite3";
import { ensureScoutDirectories, readScoutConfig, type ScoutConfig, type ScoutMode } from "./config.js";
import { openDatabase } from "./database.js";
import { createIntegrationBoundaries, type GitHubClient, type JiraClient, type ToolRunner } from "./integrations.js";
import { MemoryStore } from "./memory.js";
import { QueryService } from "./query.js";
import { IntentService } from "./intents.js";
import { RuleService } from "./rules.js";
import { UsageStore } from "./usage.js";
import { ConfigurationAssistant, NoneAssistantProvider, OpenAIAssistantProvider, type AssistantProvider } from "./assistant.js";
import { ProjectService } from "./projects.js";
import { KnowledgeService } from "./knowledge.js";
import { ToolRegistryService } from "./tool-registry.js";
import { SettingsService } from "./settings.js";

export interface ScoutServices {
  config: ScoutConfig;
  database: Database.Database;
  jira: JiraClient;
  github: GitHubClient;
  tools: ToolRunner;
  memory: MemoryStore;
  query: QueryService;
  intents: IntentService;
  rules: RuleService;
  usage: UsageStore;
  assistant: ConfigurationAssistant;
  projects: ProjectService;
  knowledge: KnowledgeService;
  toolRegistry: ToolRegistryService;
  settings: SettingsService;
  close(): void;
}

export function createScout(options: {
  mode?: ScoutMode;
  dataRoot?: string;
  port?: number;
  env?: NodeJS.ProcessEnv;
  loadEnvFile?: boolean;
  assistantProvider?: AssistantProvider;
} = {}): ScoutServices {
  const config = readScoutConfig(options);
  ensureScoutDirectories(config.paths);
  const database = openDatabase(config.paths.database);
  const integrations = createIntegrationBoundaries(config.mode, config.integrations, config.credentials);
  const memory = new MemoryStore(database);
  const usage = new UsageStore(database);
  const intents = new IntentService(config.paths.config, usage);
  const rules = new RuleService(config.paths, usage);
  const projects = new ProjectService(config.paths.config);
  const knowledge = new KnowledgeService(memory, projects);
  const toolRegistry = new ToolRegistryService(config.paths.config, integrations.tools, usage);
  const settings = new SettingsService(config.paths.config);
  const assistantProvider = options.assistantProvider
    ?? (config.mode === "live" && config.credentials.openai ? new OpenAIAssistantProvider(config.credentials.openai.token) : new NoneAssistantProvider());
  const assistant = new ConfigurationAssistant(assistantProvider);
  const query = new QueryService(memory, integrations.jira, integrations.github, toolRegistry, intents, rules, usage, projects, knowledge, assistant, settings, `http://127.0.0.1:${config.port}`);

  return {
    config,
    database,
    ...integrations,
    memory,
    query,
    intents,
    rules,
    usage,
    assistant,
    projects,
    knowledge,
    toolRegistry,
    settings,
    close() {
      database.close();
    },
  };
}
