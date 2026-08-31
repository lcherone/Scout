<p align="center">
  <img src="assets/scout-readme-banner.png" alt="Scout — Local AI context router for developers">
</p>

# Scout development handoff

This package contains the complete planning/design handoff for implementing Scout with Codex.

Scout is a local-only AI context router for developer work: it resolves natural-language requests into one or more intents, gathers Jira/GitHub/local-tool context, remembers durable project knowledge, applies scoped prompt rules and exposes the same context/read-write capabilities over MCP.

## Start here

Read:

1. [`CODEX_MASTER_PROMPT.md`](CODEX_MASTER_PROMPT.md)
2. [`ARCHITECTURE.md`](ARCHITECTURE.md)
3. [`docs/BRANDING.md`](docs/BRANDING.md)
4. [`docs/DEVELOPMENT.md`](docs/DEVELOPMENT.md)
5. [`docs/MCP.md`](docs/MCP.md)
6. [`codex/README.md`](codex/README.md)

The recommended implementation flow is the numbered prompts under `codex/`.

## Package structure

```text
scout-development-handoff/
├── CODEX_MASTER_PROMPT.md
├── ARCHITECTURE.md
├── IMPLEMENTATION_CHECKLIST.md
├── GITHUB_README_TEMPLATE.md
├── .env.example
├── assets/
│   ├── scout-logo.png
│   ├── scout-icon.png
│   ├── scout-readme-banner.png
│   └── favicons...
├── demo/
│   └── index.html
├── docs/
│   ├── BRANDING.md
│   ├── DEVELOPMENT.md
│   └── MCP.md
└── codex/
    ├── 01_FOUNDATION_UI_AND_TEST_HARNESS.md
    ├── 02_ROUTER_MEMORY_AND_CORE_INTENTS.md
    ├── 03_JIRA_GITHUB_AND_KNOWLEDGE_UI.md
    ├── 04_INTENTS_RULES_AND_CONFIG_ASSISTANT.md
    ├── 05_LOCAL_TOOLS.md
    ├── 06_MCP_AND_CODEX_WRITEBACK.md
    ├── 07_OPTIONAL_AI_AND_FINAL_POLISH.md
    └── 08_FINAL_ACCEPTANCE_AUDIT.md
```

## How to hand this to Codex

For the safest build, give Codex this repository/package and say:

```text
Read CODEX_MASTER_PROMPT.md completely, then implement codex/01_FOUNDATION_UI_AND_TEST_HARNESS.md.
Do not continue into later phases until the phase acceptance gate passes.
```

Repeat with the next numbered phase.

If you want Codex to build the whole application in one run, still instruct it to use the numbered prompts as hard internal checkpoints.

## Core constraint

Scout should be feature-rich but the codebase should remain intentionally simple:

```text
one Node.js application
one SQLite database
server-rendered UI
plain CSS / small browser JS
fixture-first tests
shared services for web + MCP
no speculative infrastructure
```
