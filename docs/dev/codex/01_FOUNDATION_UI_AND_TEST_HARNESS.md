# Phase 1 — Foundation, UI shell and test harness

Read `CODEX_MASTER_PROMPT.md` first. It is authoritative.

## Objective

Create the smallest runnable Scout application and establish the architecture/test boundaries before implementing Jira/GitHub behaviour.

Do not add AI, MCP business tools, real Jira/GitHub logic or arbitrary local-tool execution yet.

## Deliverables

### Runtime

Create a single Node.js + TypeScript app using:

- Express;
- Nunjucks;
- `better-sqlite3`;
- Zod;
- dotenv;
- Vitest;
- Playwright.

Use a minimal dev runner such as `tsx` if useful.

The HTTP server must bind to `127.0.0.1`.

Provide:

```bash
npm run dev
npm run dev:live
npm test
npm run test:ui
npm run build
npm start
```

`npm run dev` and all tests must run in fixture/mock mode.

`npm run start` is the normal compiled application entrypoint and must run in live integration mode. Provide `npm run start:fixture` for an explicit compiled fixture-mode run.

### Shared service creation

Create one simple `createScout()` / `createAppServices()` function that constructs the database, config, fixture/live integration selection and core services.

Do not introduce a DI container.

The future web server and MCP server will import these same services.

### SQLite

Implement migrations for the initial memory tables required by the master prompt:

- entities;
- aliases;
- relationships;
- facts;
- source_snapshots;
- sessions;
- interactions;
- small generic usage stats if needed.

Keep schema/migration logic obvious.

Use a temporary/test database for tests.

### Local app paths

Implement a small path/config module supporting a configurable data root and defaulting to `~/.scout`.

Create required directories lazily.

Do not place secrets there.

### Environment

Parse `.env` integration values.

Expose only health/configured booleans to the web layer.

Do not build the integration clients yet beyond minimal interfaces/health stubs.

### UI

Use `demo/index.html` and `docs/BRANDING.md` as references, not as code that must be copied blindly.

Implement:

- sparse landing page;
- centred Scout icon;
- `What would you like to do?` composer;
- example buttons;
- footer links;
- integration status dots;
- full-page placeholder routes for Knowledge, Intents, Tools, Rules, MCP, History and Settings;
- no landing header;
- compact header only on internal/result pages;
- semantic CSS variables;
- bundled Scout assets;
- responsive basics.

At this phase, submitting a prompt can produce a mocked result screen, but structure it so later query results can populate:

- original request;
- intent plan;
- entities;
- output;
- knowledge;
- rules;
- memory summary.

### Fixture/test boundary

Create fixture/live interface shapes for Jira, GitHub and tool runner now, but only fixture behaviour is required in this phase.

Do not add a framework for this. Plain objects/functions are enough.

### Playwright

Add one critical UI test:

```text
landing opens
→ prompt submits
→ result replaces landing
→ New prompt returns to landing
→ Knowledge opens as a full page
```

## Explicit exclusions

Do not implement:

- React/Vue/SPA;
- AI provider;
- real Jira/GitHub reads;
- Stoker execution;
- MCP CRUD;
- dynamic intent builder;
- elaborate settings;
- theme editor;
- generic plugin architecture.

## Acceptance gate

Before ending this phase:

- `npm test` passes;
- Playwright smoke flow passes;
- app launches in fixture mode;
- UI uses real Scout assets;
- integration secrets are not exposed;
- source tree remains shallow and understandable.

Report the resulting source tree and any dependency added beyond the master stack.
