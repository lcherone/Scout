# Phase 8 — Final acceptance and simplicity audit

Read `CODEX_MASTER_PROMPT.md` and `IMPLEMENTATION_CHECKLIST.md`.

Do not add new product features in this phase unless necessary to satisfy an explicit acceptance item.

## 1. Functional audit

Run every master acceptance criterion and mark pass/fail with evidence.

Use fixture mode for repeatable automated checks and explicit read-only live smoke checks only where useful.

## 2. Test audit

Run:

```bash
npm test
npm run test:ui
npm run build
```

Run lint/typecheck if configured.

Verify tests cannot accidentally use live Jira/GitHub/Stoker/OpenAI.

## 3. Security audit

Search the codebase for:

- `exec(`;
- `shell: true`;
- accidental token logging;
- `.env` values in templates;
- raw user text becoming command arguments without schema validation;
- MCP handlers bypassing service validation.

Fix violations.

## 4. Architecture/simplicity audit

Look specifically for overengineering introduced during development.

Challenge every:

- factory;
- manager;
- base class;
- registry abstraction;
- wrapper around a wrapper;
- directory containing only one tiny file;
- dependency used in only one trivial place;
- generic workflow mechanism;
- duplicated web/MCP business logic.

Simplify where doing so makes the code easier to read without reducing tested behaviour.

Do **not** perform aesthetic rewrites for their own sake.

## 5. UX audit

Verify:

- no full header on landing;
- Scout logo displays correctly;
- status footer works;
- result replaces landing;
- New prompt works;
- full-page Knowledge/Intents/Tools/Rules/MCP/History/Settings;
- breadcrumbs work several levels deep;
- constrained natural-language knowledge statements require explicit confirmation;
- projects, tickets, people, repositories, sites, tools, aliases, facts and relationships can be managed manually;
- Knowledge edits and AI-assisted triage preserve immutable source evidence and use the audited proposal boundary;
- every Knowledge item is MCP-private by default and exposure is controlled per entity, alias, fact and relationship;
- exact MCP record reads cannot enumerate unrelated Knowledge or traverse into private entities;
- CRUD screens have simple/advanced flows;
- MCP setup is understandable;
- dark/vibrant branding is consistent.

## 6. Documentation

Ensure README covers:

- what Scout is;
- local-only nature;
- install/run;
- `.env` setup without secrets;
- mock vs live development;
- MCP setup;
- major workflows;
- testing.

Use `assets/scout-readme-banner.png`.

Keep docs direct and avoid marketing claims that are not implemented.

## 7. Final report

Produce a concise report with:

- implemented capabilities;
- tests/counts;
- explicit remaining limitations;
- live integrations tested/not tested;
- any deviation from master architecture;
- final source tree;
- dependencies and justification.
