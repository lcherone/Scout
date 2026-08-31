# Phase 7 — Optional AI and final product polish

Read the master prompt first.

## Objective

Add optional OpenAI/general-provider behaviour only after deterministic Scout workflows are already complete.

## Provider

Implement the small AssistantProvider contract.

Required providers:

- none;
- fixture/mock;
- OpenAI.

A command/Codex provider is optional only if it remains simple and is genuinely useful.

Do not route every query through AI.

## Ambiguous classification

Use AI only when deterministic planning leaves unresolved intent content.

For a mixed request, preserve deterministic operations and classify only the unresolved portion.

Validate classification output against known intent IDs/schema.

## General query

A non-work query may route to the configured provider.

Do not inject unrelated Jira/GitHub/project memory.

If current/live information is required and the configured provider lacks current-information capability, state that clearly rather than fabricate freshness.

## Configuration assistant

Finish OpenAI-backed proposals for:

- intents;
- tools;
- rules.

All proposal safety gates from earlier phases remain mandatory.

## Optional context summarisation

Only use AI summarisation where source context is too large after deterministic trimming.

Mark generated summaries as derived data.

Do not replace source snapshots with summaries.

## AI-assisted Knowledge triage

Extend the existing reviewed Knowledge proposal service rather than adding a second write path.

AI may propose:

- new facts or relationships;
- duplicate entity merges;
- stale or conflicting fact review;
- normalization of project, repository, person and site records;
- promotion of repeated evidence-backed observations.

Every proposal must be schema validated, show its evidence/provenance and require explicit confirmation before it changes durable Knowledge. Source snapshots remain immutable. Accepted, rejected and edited proposals must remain auditable. Scout must still support all manual Knowledge editing with AI disabled.

## History/settings/data polish

Finish:

- History page;
- useful Settings content/defaults;
- memory/source freshness options where already required;
- data export/backup;
- development/mock diagnostics;
- future Appearance placeholder only.

Do not build a theme editor.

## UI polish

Use the supplied Scout brand assets and `docs/BRANDING.md`.

Ensure:

- landing remains sparse;
- dark theme feels intentional;
- vivid brand colour is concentrated around identity/highlights;
- knowledge pages are readable at depth;
- result plan is easy to scan;
- mobile/basic responsive use is acceptable;
- integration dots are subtle.

## Tests

Add provider fixture tests so normal test runs never call OpenAI.

Playwright critical flows should all pass.

## Acceptance gate

Scout remains fully useful without `OPENAI_API_KEY` and becomes more flexible, not more dependent, when AI is configured. AI-assisted Knowledge triage uses the same confirmation and audit boundary as deterministic/manual proposals.
