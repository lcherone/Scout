# Phase 3 — Jira, GitHub and knowledge drill-down

Read the master prompt first.

## Objective

Replace fixture-only external enrichment with safe live-capable Jira/GitHub clients while retaining fixture mode as the default development/test path. Build the real Knowledge UX over persisted data.

## Jira

Implement a narrow live Jira client using native `fetch`.

Only implement reads required by current intents:

- issue;
- comments;
- linked issue data;
- linked pull requests from Jira Development information, with remote-link fallback;
- minimal project metadata if required.

Paginate comments to completion. When Jira reports linked pull requests, resolve every unique PR through GitHub before compiling the ticket result.

Normalize into Scout's internal source/entity model.

Support configured custom-field mappings without hardcoding one Jira instance into generic code.

Never expose tokens.

## GitHub

Implement a narrow live GitHub client using native `fetch`.

Only implement reads required by current intents:

- PR metadata;
- files/diff data;
- commits;
- reviews;
- review comments;
- issue comments;
- repository metadata.

Normalize people/repository/PR relationships.

Extract linked Jira keys from title/body/branch/commits where practical.

Do not auto-merge people based on similar display names.

## Live vs fixture

Fixture clients remain the default for `npm run dev` and tests.

`npm run dev:live` may use `.env` integrations.

`npm run start` is the normal compiled live entrypoint; `npm run start:fixture` is the explicit compiled fixture alternative.

Implement explicit fixture capture commands for Jira/GitHub if not already done.

A fixture capture must be read-only and sanitized.

## Query enrichment execution contract

Intent detection must drive source reads; it is not only explanatory UI.

After planning a request, the shared query service must:

1. merge the context requirements from every detected intent;
2. resolve each required Jira issue, GitHub pull request/repository and linked entity through the selected fixture/live client;
3. fetch each shared source once per query, even when several operations require it;
4. normalize and persist the fresh evidence with source timestamps/provenance;
5. compile the result or Codex-ready prompt only after the required enrichment has completed.

Examples:

- `ticket_details`, `start_ticket` and `branch_name` for the same Jira key share one Jira issue refresh;
- a Jira ticket refresh gathers every comment and discovers its linked PRs through Jira's Development API/remote links; each linked PR is then enriched through GitHub with description, commits, files, reviews, inline review comments and conversation comments;
- `code_review` fetches the PR metadata, files/diff, commits, reviews and comments, then resolves linked Jira keys before compiling the review prompt;
- a combined Jira + GitHub request waits for both source requirements before compilation.

Fixture mode must exercise the same orchestration path through fixture clients. In live mode, required reads must use the live clients configured through `.env`; remembered data may be shown as cached context, but must not be presented as freshly fetched evidence.

If a required integration is missing or a read fails, show the failed requirement and a useful partial-result/error state. Do not silently compile as though the source fetch succeeded.

Stoker tool actions continue through the fixture tool boundary in this phase. Phase 5 replaces that placeholder with the safe registered adapter, using the same rule: execute the detected read action and include its structured result before compiling the combined output.

## Health

Make the landing/footer integration dots real:

- configured + lightweight health succeeds → green;
- missing config or failed health → red;
- OpenAI remains optional.

Do not display configuration values.

## Knowledge pages

Implement full-page routes for:

### Knowledge home

- global search;
- Projects;
- Tickets;
- People;
- Pull requests;
- Repositories;
- Sites/environments.

### Collection pages

A table/list with useful linked counts/summary and `View`.

### Detail pages

Show:

- canonical details;
- aliases;
- facts/provenance;
- relationships;
- source freshness;
- related interactions;
- linked source records where useful.

### Breadcrumbs

Every nested page must preserve context.

Example:

```text
Knowledge / Projects / Atlas Demo Store / Tickets / DEMO-1042
```

Do not hardcode only one drill-down path. Links should derive from entity relationships.

## People

Person pages must expose where the person appeared:

- authored PRs;
- reviews/comments;
- Jira relationships;
- project relationships;
- evidence-backed observations.

They must also support reviewed cross-provider identity links. Jira and GitHub person records stay distinct, an explicit `same_person_as` link is navigable in both directions, likely matches may be suggested without automatic merging, and the relationship remains MCP-private unless explicitly exposed.

Clearly distinguish source observations from promoted/manual rules.

## Tests

Add contract tests for live-client normalization using captured fixtures, not network calls.

Add query-service orchestration tests with client spies proving that:

- detected Jira/GitHub intents invoke the required client reads;
- the canonical multi-intent Jira request fetches `DEMO-1042` once;
- PR review enrichment resolves its linked Jira ticket before prompt compilation;
- ticket enrichment paginates Jira comments, resolves every Jira-linked PR and retains comment/review bodies as provenance-backed evidence;
- failed or unavailable source requirements cannot be labelled fresh.

Add Playwright coverage for:

```text
Knowledge
→ Projects
→ project detail
→ linked ticket
→ breadcrumb back
```

and a People detail flow.

## Acceptance gate

- live clients are narrow and credential-safe;
- fixture mode remains completely functional;
- Knowledge drill-down is usable several levels deep;
- breadcrumbs preserve context;
- repeated live refreshes update rather than duplicate entities;
- detected Jira/GitHub actions perform their required reads before output compilation;
- shared requirements are fetched once per query;
- ticket and PR discussion is readable in compiled output and in a dedicated Knowledge feedback panel;
- tests never require the network.
