# Phase 2 — Router, memory and core intents

Read `CODEX_MASTER_PROMPT.md` first.

Assume Phase 1 is complete and passing.

## Objective

Make Scout useful with deterministic fixture-backed work requests before adding live integrations.

Implement the complete local query pipeline using fixtures and SQLite.

## Symbol extraction

Implement and test:

- Jira keys;
- Jira browse URLs;
- GitHub repository URLs;
- GitHub PR URLs;
- registered tool alias references anywhere in a sentence;
- known local aliases from memory/config.

Keep extractors explicit.

## Multi-intent planner

Implement a planner that can produce zero-to-many deterministic operations.

Each operation must expose enough trace information to render:

- intent ID;
- confidence/match reason;
- required context;
- dependencies/order.

Merge duplicate context requirements.

Do not create a general workflow engine.

### Required planner tests

Include at least the canonical master cases and variants where important words/tools appear at the start, middle and end of the sentence.

Explicitly test:

```text
Before I start DEMO-1042, show me the ticket details,
create a branch name and use stoker to list atlas-demo.
```

Expected plan contains multiple intents and one shared ticket requirement.

## Initial intent definitions

Implement fixture-backed versions of:

- `code_review`;
- `start_ticket`;
- `ticket_details`;
- `branch_name`;
- `knowledge_query`;
- `general_query` placeholder;
- tool action recognition placeholder.

These may be declarative definitions backed by a small fixed set of enrichment/output primitives.

Do not allow intent JSON to execute code.

## Memory store

Implement clear, small functions for:

- upserting entities;
- attaching aliases;
- linking entities;
- adding facts with provenance;
- storing source snapshots;
- starting/continuing sessions;
- recording interactions;
- reading entity detail;
- basic alias resolution;
- FTS-backed search.

Test repeated ingestion to ensure entities/relationships do not duplicate unnecessarily.

## Canonical fixture data

Create stable fixture data for:

- `DEMO-1042`;
- Atlas Demo Store project mapping;
- `example-org/sample-storefront/pull/42`;
- PR author/reviewers;
- linked ticket extraction;
- Stoker `atlas-demo` response placeholder.

The fixture data can be representative and sanitized. It need not be a perfect copy of live APIs yet.

## Branch name

For the canonical `DEMO-1042` fixture, produce:

```text
DEMO-1042-atlas-cache-catalog-lookups
```

Test it exactly.

## Prompt compilation

Produce stable prompts for:

- code review;
- start ticket.

Prompt output must be context-rich but not dump every stored record.

Write golden/snapshot tests using fixture input.

## Result UI

Replace the Phase 1 mocked result with actual fixture query output.

Update the landing composer suggestions so they:

- rotate through a small curated set instead of always showing the same four items;
- prefer suggestions relevant to recognizable text as the user types, such as Jira, GitHub PR or Stoker wording;
- only populate the composer when selected, leaving submission as an explicit separate action;
- never behave as navigation links or open unrelated pages;
- remain fixture-friendly and deterministic in tests without using AI.

Show:

- request;
- all planned intents;
- match reasons;
- resolved entities;
- output/prompt;
- local knowledge summary;
- applied rules placeholder;
- memory update count;
- follow-up session composer.

## Acceptance gate

`npm test` must prove:

- position-independent extraction;
- multiple intents;
- deduplicated requirements;
- exact branch name;
- stable prompts;
- memory idempotency;
- local knowledge lookup.

Playwright should cover the canonical multi-intent request in fixture mode and prove a composer suggestion populates the input without navigating or submitting it.

Do not add live Jira/GitHub yet unless required solely to capture sanitized fixtures, and if you do, make that an explicit one-off fixture action.
