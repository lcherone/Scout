# Scout MCP

Scout exposes the same local query, memory, intent, rule and tool services used by its web application through a local stdio MCP server.

## Build and diagnose

```bash
npm run build
npm run mcp:doctor
npm run mcp:config
```

`mcp:config` prints the current Codex TOML block using the installed Node executable and Scout entrypoint. Copy that block into `~/.codex/config.toml`; Scout never edits client configuration automatically.

The direct server command is:

```bash
scout mcp --stdio
```

From this checkout, the equivalent command is:

```bash
node dist/main.js mcp --stdio
```

The installed/compiled MCP command uses live integrations by default. Add `--fixture` only for local contract testing.

## Codex workflow

1. Call `context.build` with the task and optional working directory.
2. If an exact symbol is missing, call `context.resolve`.
3. Record durable discoveries with `memory.add_fact`, `memory.upsert` or `memory.link`.
4. When the user states a lasting coding constraint or asks you not to repeat a behaviour, call `rules.suggest`. It saves a disabled, deduplicated proposal in Rules for review; test it and enable it only with explicit approval.
5. Validate intent, rule and tool changes before persisting or enabling them.
6. Call `interactions.record` with a concise result summary at a useful completion point.

## Knowledge exposure

Knowledge is private by default. The user exposes an entity identity, aliases, facts and relationships separately from the Scout Knowledge editor.

- Reads require one exact entity ID, canonical key or explicitly exposed alias.
- `context.build` includes only exact exposed records explicitly referenced by the task or its `references` input.
- A relationship appears only when the relationship and both endpoints are exposed.
- Source payloads, source snapshots and interaction history are not part of the Knowledge projection.
- MCP clients cannot change exposure flags.
- MCP-created entities, facts and relationships remain private until reviewed in Scout.

Private and missing records deliberately return the same non-disclosing response.

## Minimal AGENTS.md

```md
Use Scout MCP for task/project context.

At the start of substantial work, call `context.build` with the user's task and current working directory.

If relevant context appears missing, search/resolve it through Scout rather than silently assuming it does not exist.

Write back durable project knowledge and useful relationships when they are discovered.

When the user states a lasting coding constraint or asks you not to repeat a behaviour, call `rules.suggest`. Leave the saved suggestion disabled until the user reviews and approves it.
```

## Credentials

Jira, GitHub and OpenAI credentials remain in `.env`. They are never included in MCP setup, tool responses or generated context.
