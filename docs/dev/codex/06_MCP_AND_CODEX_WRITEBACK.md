# Phase 6 — MCP and Codex recovery/write-back

Read the master prompt and `docs/MCP.md` first.

## Objective

Make Scout's local knowledge/context available as a first-class MCP server and make write-back reliable enough that Codex can keep Scout current when the user bypasses the web UI.

## Shared implementation

MCP must import the same services as the web app.

Do not duplicate routing, memory or configuration business logic in MCP handlers.

## Server

Implement stdio invocation:

```bash
scout mcp --stdio
```

Add:

```bash
scout mcp config
scout mcp doctor
```

where useful.

## Context tools

Implement:

- `context.build`;
- `context.resolve`;
- `context.trace`.

`context.build` should accept at least:

- user task/query;
- optional cwd/repository path;
- refresh policy.

It returns a structured context result suitable for Codex.

## Knowledge exposure boundary

MCP is deny-by-default and must not mirror Scout's database or perform broad knowledge injection.

- every entity, alias, fact and relationship starts MCP-private;
- exposure is controlled only from Scout's Knowledge UI, not by an MCP client;
- an MCP read must request one exact entity by ID, canonical key or explicitly exposed alias;
- entity exposure reveals only its identity, not its structured source payload, source snapshots, interactions, aliases, facts or relationships;
- aliases and facts require their own exposure flag;
- a relationship is returned only when the relationship and both endpoint entities are exposed;
- `context.build` may include exposed Knowledge only when the task explicitly references that exact entity or exposed alias;
- search/list/context tools must not enumerate or inject unrelated exposed or private records;
- private and missing records use the same non-disclosing response.

MCP writes create private items. The client cannot make its own writes MCP-visible.

## Memory tools

Implement read/write tools from the master prompt.

Agent-written facts must record provenance.

Use schema validation on every MCP write.

Agent-written facts remain MCP-private until the user exposes them in Scout.

## Entity/config tools

Expose:

- entity/project/ticket/PR/person reads;
- intent CRUD/validate/test;
- rule CRUD/validate/test;
- tool CRUD/validate/test/run;
- interaction recording.

Do not expose `.env` values.

## Recovery flow

Add a full integration test simulating:

```text
Codex starts directly with "work on DEMO-1042"
→ calls context.build
→ receives ticket/project context
→ discovers a durable project fact
→ writes it through memory.add_fact
→ later context.build returns that fact when relevant
```

Also test:

```text
Codex encounters an unknown symbol
→ memory.search misses
→ context.resolve uses configured fixture source
→ new entity/link is persisted
```

## Configuration write-back

Test a Codex-style change to a rule/intent/tool through MCP.

Important:

- validate before persistence;
- unsupported executable tool remains disabled;
- mock test must be possible before enable.

## MCP UI

Implement the dedicated MCP page based on the demo:

- Ready/unavailable status;
- stdio command;
- copyable client setup snippet;
- connection/doctor result;
- capabilities;
- explanation of retrieve/recover/write-back lifecycle.

Do not automatically edit client configuration in this phase.

## Documentation

Finish `docs/MCP.md` with real commands and setup examples.

Document the minimal AGENTS.md recommendation.

## Tests

Unit/contract tests must run the MCP handlers against fixture services and temporary data.

Do not require a running external MCP client for automated tests.

## Acceptance gate

A Codex client can meaningfully use explicitly exposed Scout context without receiving unrelated Knowledge, and Scout gains private durable knowledge from that work through validated write-back. Exposure remains controlled by the user in Scout.
