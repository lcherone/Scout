import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import type { ScoutServices } from "./app.js";
import { ScoutMcpService } from "./mcp.js";

function structured(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : { value };
}

export function createMcpServer(services: ScoutServices) {
  const handlers = new ScoutMcpService(services);
  const server = new McpServer({ name: "scout", version: "0.1.0" }, {
    instructions: "Scout provides local task context and durable write-back. Knowledge is deny-by-default: request one exact entity ID, canonical key or exposed alias. context.build includes only explicitly referenced, separately exposed items. MCP-created entities, facts and links remain private until the user exposes them in Scout. When the user states a lasting coding constraint or asks you not to repeat a behaviour, use rules.suggest to remember a disabled proposal for review; never enable it automatically. Never request or store credentials.",
  });

  for (const definition of handlers.listTools()) {
    server.registerTool(definition.name, {
      description: definition.description,
      inputSchema: definition.inputSchema,
      annotations: { readOnlyHint: definition.readOnly, destructiveHint: false, idempotentHint: definition.readOnly },
    }, async (input) => {
      try {
        const result = await handlers.call(definition.name, input);
        const payload = structured(result);
        return { content: [{ type: "text" as const, text: JSON.stringify(payload, null, 2) }], structuredContent: payload };
      } catch (error) {
        return { isError: true, content: [{ type: "text" as const, text: error instanceof Error ? error.message : "Scout MCP request failed." }] };
      }
    });
  }
  return server;
}

export async function runMcpStdio(services: ScoutServices): Promise<void> {
  const server = createMcpServer(services);
  const transport = new StdioServerTransport();
  await server.connect(transport);
}
