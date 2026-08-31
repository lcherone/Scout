#!/usr/bin/env node
import { createScout } from "./app.js";
import { createWebApp } from "./web.js";
import { FixtureAssistantProvider } from "./assistant.js";
import { getMcpSetup, mcpDoctor } from "./mcp-setup.js";
import { runMcpStdio } from "./mcp-server.js";

function argumentValue(name: string): string | undefined {
  const index = process.argv.indexOf(name);
  return index >= 0 ? process.argv[index + 1] : undefined;
}

const isMcp = process.argv[2] === "mcp";
const mcpSubcommand = process.argv[3];
const services = createScout({
  mode: isMcp ? (process.argv.includes("--fixture") ? "fixture" : "live") : (process.argv.includes("--live") ? "live" : "fixture"),
  dataRoot: argumentValue("--data-root"),
  port: argumentValue("--port") ? Number(argumentValue("--port")) : undefined,
  assistantProvider: process.argv.includes("--assistant-fixture") ? new FixtureAssistantProvider() : undefined,
});

if (isMcp) {
  if (mcpSubcommand === "config") {
    process.stdout.write(getMcpSetup(services.config.paths.root).codexToml);
    services.close();
  } else if (mcpSubcommand === "doctor") {
    const result = mcpDoctor(services);
    process.stdout.write(`${JSON.stringify(result, null, 2)}\n`);
    services.close();
    if (!result.ok) process.exitCode = 1;
  } else if (mcpSubcommand === "--stdio") {
    await runMcpStdio(services);
  } else {
    process.stderr.write("Usage: scout mcp --stdio | scout mcp config | scout mcp doctor\n");
    services.close();
    process.exitCode = 1;
  }
} else {
  const server = createWebApp(services).listen(services.config.port, "127.0.0.1", () => {
    console.log(`Scout (${services.config.mode}) listening on http://127.0.0.1:${services.config.port}`);
  });

  function stop() {
    server.close(() => {
      services.close();
      process.exit(0);
    });
  }

  process.on("SIGINT", stop);
  process.on("SIGTERM", stop);
}
