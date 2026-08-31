# Phase 4 — Intent/rule CRUD and configuration intelligence helper

Read the master prompt first.

## Objective

Make Scout's behaviour manageable without editing source code while keeping definitions constrained and safe.

Do not build a plugin platform or a general workflow DSL.

## Intent storage/service

Implement schema-validated local intent configuration.

Use the simple configuration layout described in the master prompt.

The initial built-in intents should appear in the management UI and use the same validation/test representation where practical.

Support:

- list;
- create;
- read;
- update;
- enable;
- disable;
- validate;
- mock-test;
- usage count / last used.

If editing a built-in requires an override rather than modifying source defaults, implement the smallest obvious override model and document it.

## Intent editor

Implement:

- simple guided form;
- advanced JSON editor;
- validation errors;
- test examples/matcher preview;
- mock result preview;
- explicit Save;
- Enable/Disable.

Do not activate invalid definitions.

## Rules

Implement Markdown/frontmatter rule loading and CRUD.

Scopes initially:

- global;
- intent;
- project;
- repository;
- person;
- tool.

Support priority and enabled state.

Add UI for:

- list;
- create/edit;
- simple form;
- advanced raw Markdown/frontmatter;
- match preview;
- test injection;
- enable/disable;
- usage/match stats.

## Context integration

Replace rule placeholders in actual generated work prompts.

Test matching/non-matching and priority order.

## Configuration assistant

Create one small service used for Intents, Tools and Rules.

At this phase implement intent and rule proposals.

When OpenAI is not configured, show that the intelligence helper is unavailable while manual forms remain fully functional.

When a provider is available:

```text
plain-English request
→ provider
→ proposed structured definition
→ Zod parse
→ semantic validation
→ mock test/preview
→ user edits/reviews
→ explicit save
```

The AI proposal must never be written directly to disk/database.

## AI abstraction

If the generic AssistantProvider contract is needed here, add the smallest possible contract and a `none` provider plus fixture/mock provider for tests.

Do not implement general OpenAI query handling yet unless unavoidable.

## Tests

Intent CRUD:

- create valid;
- reject invalid;
- disable stops match;
- match preview;
- output preview;
- multi-intent compatibility.

Rules:

- scope match;
- non-match;
- priority;
- disabled;
- prompt output.

Configuration helper:

- valid AI proposal;
- malformed JSON;
- unsafe/unsupported intent primitives;
- nothing is persisted until explicit save.

Playwright:

```text
Add Intent
→ use guided editor
→ validate
→ test fixture
→ save
→ appears in list
```

and one rule create/edit flow.

## Acceptance gate

The user can extend Scout's routing and prompt rules without source edits, but only through constrained schemas and testable primitives.
