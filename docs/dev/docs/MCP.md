# Scout MCP

Scout MCP is a first-class read/write interface for Codex and other MCP clients.

It exists so Scout remains useful even when the user bypasses the Scout web UI and talks to Codex directly.

## Server

Preferred local invocation:

```bash
scout mcp --stdio
```

The web application and MCP process use the same service modules and local data directory. Run `scout mcp config` to generate a Codex TOML block with the current absolute entrypoint and data-root values.

From this checkout:

```bash
npm run build
npm run mcp:config
npm run mcp:doctor
npm run mcp
```

## Codex lifecycle

At the start of substantial work:

```text
context.build
```

If context is missing:

```text
memory.search
context.resolve
```

When durable knowledge is discovered:

```text
memory.add_fact
memory.link
memory.upsert
```

When Scout-managed configuration needs to change:

```text
intents.*
rules.*
tools.*
```

At useful task completion points:

```text
interactions.record
```

## Write-back policy

Write back durable facts, relationships and conventions that are likely to be useful beyond the current edit.

Do not write every implementation thought or temporary debugging detail.

Preserve provenance for Codex-created facts.

Do not silently convert a single review comment into a global rule.

Every MCP-created entity, fact and relationship is private until reviewed in Scout's Knowledge editor. MCP clients cannot enable exposure.

## Exposure policy

- an entity identity, alias, fact and relationship are exposed separately;
- reads require one exact entity ID, canonical key or exposed alias;
- context construction includes only exact exposed references present in the task or its explicit `references` list;
- relationships require the relationship and both endpoint identities to be exposed;
- source payloads, snapshots and interaction history are excluded from the Knowledge projection;
- private and missing records return the same response.

## Minimal AGENTS.md recommendation

```md
Use Scout MCP for task/project context.

At the start of substantial work, call `context.build` with the user's task and current working directory.

If relevant context appears missing, search/resolve it through Scout rather than silently assuming it does not exist.

Write back durable project knowledge and useful relationships when they are discovered.
```

## Setup UI

Scout exposes an MCP page that shows:

- status;
- stdio command;
- setup snippet;
- capability summary;
- connection test;
- write-back explanation.

Do not show Jira/GitHub/OpenAI secrets in MCP setup.
