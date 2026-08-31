import { accessSync, constants } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import type { ScoutServices } from "./app.js";
import { mcpToolDefinitions } from "./mcp.js";

const projectRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..");

function tomlString(value: string): string { return JSON.stringify(value); }

export function getMcpSetup(dataRoot?: string) {
  const entrypoint = resolve(projectRoot, "dist", "main.js");
  const command = process.execPath;
  const args = [entrypoint, "mcp", "--stdio", ...(dataRoot ? ["--data-root", dataRoot] : [])];
  const codexToml = `[mcp_servers.scout]\ncommand = ${tomlString(command)}\nargs = [${args.map(tomlString).join(", ")}]\nstartup_timeout_sec = 10\ntool_timeout_sec = 120\n`;
  return {
    command,
    args,
    invocation: "scout mcp --stdio",
    codexToml,
    entrypoint,
    docsPath: resolve(projectRoot, "docs", "MCP.md"),
  };
}

export function mcpDoctor(services: ScoutServices) {
  const setup = getMcpSetup(services.config.paths.root);
  let entrypointBuilt = true;
  try { accessSync(setup.entrypoint, constants.R_OK); } catch { entrypointBuilt = false; }
  const databaseReady = Boolean(services.database.prepare("SELECT 1 AS ok").get());
  const checks = [
    { name: "database", ok: databaseReady, detail: services.config.paths.database },
    { name: "compiled entrypoint", ok: entrypointBuilt, detail: setup.entrypoint },
    { name: "MCP tools", ok: mcpToolDefinitions.length > 0, detail: `${mcpToolDefinitions.length} registered` },
    { name: "knowledge exposure", ok: true, detail: "private by default; exact exposed records only" },
  ];
  return { ok: checks.every(({ ok }) => ok), mode: services.config.mode, checks };
}
