# Scout
## Product and implementation plan

### 1. Product definition

Scout is a local-only AI entrypoint for development work.

It is not primarily a chatbot and it is not intended to become a general autonomous agent. Its job is to accept one natural-language request, understand what kind of operation the user is trying to perform, resolve the symbols in the request, gather the right evidence, remember what it learns, compile scoped context, and then either:

1. produce a prompt or structured result;
2. invoke an explicitly configured local CLI tool;
3. delegate an ambiguous/general request to an optional AI provider;
4. expose the same knowledge and capabilities to Codex or another client through MCP.

The core pipeline is:

```text
question
  ↓
normalise + extract symbols
  ↓
deterministic intent routing
  ↓
AI classification only if unresolved
  ↓
resolve known entities from local memory
  ↓
refresh/gather required external or CLI context
  ↓
normalise and remember discoveries
  ↓
compile scoped context + matching prompt rules
  ↓
produce result / prompt / explicit action
  ↓
store interaction and relationships
```

The application itself remains local. It binds only to localhost, has no hosted backend, no telemetry, no cloud database and no CDN dependencies.

Permitted outbound connections are explicitly configured integrations such as Jira, GitHub and an optional AI provider. Local commands such as Git, Stoker and Codex run as child processes on the same machine.

---

## 2. Primary design principles

### Deterministic first, AI second

Known work requests should not require AI just to discover what they mean. A request may resolve to one intent or to several ordered intents sharing the same context.

Examples:

```text
Do a full code review of https://github.com/example-org/sample-storefront/pull/42
```

This contains a GitHub pull-request symbol and a strong `code_review` verb pattern. It should route directly.

```text
create a branch name for DEMO-1042
```

This contains a Jira key plus an explicit branch-name operation. It should route directly.

```text
stoker list atlas-demo
```

This starts with a registered local tool and can be parsed deterministically.

Only a query that cannot be routed with acceptable confidence should be sent to the configured AI provider for classification or general handling.

This keeps the application fast, cheap, explainable and usable with OpenAI disabled.

### Evidence before generated knowledge

Jira, GitHub and local CLI results are source evidence.

AI summaries are derived information and must never silently replace the source.

Every remembered fact should have provenance so the system can distinguish:

- source fact;
- manually supplied knowledge;
- deterministic derived fact;
- AI-generated summary or inference.

### Relevant memory, not transcript stuffing

The system should remember every interaction, but should not send the entire history to Codex/OpenAI.

Store three separate layers:

1. **Interaction history** — what was asked and what happened.
2. **Source snapshots** — what Jira/GitHub/CLI actually returned.
3. **Knowledge graph** — normalized projects, people, tickets, PRs, repositories, sites, aliases, relationships and durable facts.

For each new request the context compiler selects only relevant information.

### Local-first and explicit execution

Reading local state may happen automatically when it matches a known read-only intent.

Actions capable of modifying code, branches, infrastructure or remote services require an explicit user action.

Never take arbitrary text from the input box and execute it through a shell.

---


## 2A. Simplicity and development-speed contract

Scout is feature-rich at the product level but must remain deliberately boring at the code level.

This is a single-user, local-only application. Optimize for:

```text
fast iteration
obvious code
small modules
low dependency count
easy fixture-driven tests
easy Codex modification
```

Do **not** optimize for hypothetical scale, multi-tenancy, distributed execution or third-party plugin ecosystems.

Hard constraints for the initial implementation:

```text
one Node.js process
one SQLite database
one web application
one MCP entrypoint sharing the same services
plain server-rendered HTML
plain CSS
small browser-side JavaScript
no build-heavy frontend pipeline unless genuinely required
```

Do not introduce any of the following without a concrete requirement that cannot be met cleanly otherwise:

```text
React / Next.js / Vue SPA architecture
NestJS or a large application framework
ORM
dependency-injection container
event bus
message queue
Redis
Docker requirement
microservices
vector database
background worker system
generic workflow engine
runtime plugin framework
repository/domain/service layers for every table
```

Use the **rule of three** before extracting generic abstractions. Prefer a small duplicated branch over a premature framework when only one or two cases exist.

Files should be split when they become difficult to navigate, not because an architectural pattern says a layer must exist.

The application should remain understandable by opening `src/` and reading a small set of clearly named modules.

---

## 3. Recommended technical shape

Use a single Node.js application.

Recommended stack:

| Area | Choice |
|---|---|
| Runtime | Node.js + TypeScript |
| HTTP server | Express |
| Database | SQLite via `better-sqlite3` |
| Validation | Zod or equivalent small schema layer |
| Views | Nunjucks |
| Browser interaction | Small vanilla JS modules; Alpine.js only if it clearly reduces code |
| Styling | Local CSS, no runtime CDN |
| External HTTP | native `fetch` |
| CLI execution | `child_process.spawn`, `shell: false` |
| MCP | official MCP SDK |
| Search | SQLite FTS5 |
| Tests | Vitest for unit/contract tests; Playwright for critical UI flows |

There should not be separate frontend/backend repositories, containers, queues, Redis, an event broker or a vector database in the first implementation.

Run the application as one process:

```text
scout
├── HTTP UI on 127.0.0.1
├── SQLite database
├── Jira/GitHub clients
├── prompt/context compiler
├── CLI registry
└── optional MCP stdio entrypoint
```

The `scout mcp --stdio` command imports the exact same application services without starting the web UI. No separate daemon or second application architecture is required.

---

## 4. Suggested local data layout

```text
project-root/
├── .env
└── ...

~/.scout/
├── data/
│   └── scout.sqlite
├── config/
│   ├── content.json
│   ├── projects.json
│   ├── intents.json
│   └── tools.json
├── rules/
│   ├── global/
│   ├── intents/
│   ├── projects/
│   ├── repositories/
│   ├── people/
│   └── tools/
├── cache/
└── logs/
```

External credentials/configuration are loaded from `.env` and are **not editable through the UI**.

Typical variables:

```text
JIRA_BASE_URL=
JIRA_EMAIL=
JIRA_API_TOKEN=

GITHUB_TOKEN=

OPENAI_API_KEY=
OPENAI_MODEL=
```

The UI may show only connection health/status. It must never render secret values.

A status of `connected` means the required environment variables are present and a lightweight health check has succeeded. Missing/failed connections are shown as unavailable. OpenAI remains optional.

No generated knowledge should be hidden in application source code.

---

## 5. Core domain model

Do not create separate bespoke tables for every possible integration object. Use a small entity graph.

### entities

Represents anything addressable by the application.

Suggested types:

```text
project
repository
ticket
pull_request
person
branch
site
environment
tool
document
session
```

Example:

```json
{
  "id": "ent_...",
  "type": "ticket",
  "canonical_key": "jira:DEMO-1042",
  "name": "DEMO-1042",
  "title": "Cache catalog lookups",
  "data": {},
  "first_seen_at": "...",
  "last_seen_at": "..."
}
```

### aliases

Allows many symbols to resolve to one entity.

Examples:

```text
DEMO-1042
https://jira.example.test/browse/DEMO-1042

atlas-demo
atlas demo store
atlas

example-org/sample-storefront
https://github.com/example-org/sample-storefront
```

This is the basis of the symbol lookup requested in the product concept.

### relationships

Examples:

```text
ticket --belongs_to--> project
repository --belongs_to--> project
pull_request --belongs_to--> repository
pull_request --implements--> ticket
pull_request --authored_by--> person
review_comment --authored_by--> person
site --belongs_to--> project
project --has_local_repository--> repository
```

Relationship metadata can retain confidence and provenance.

### facts

Durable observations or knowledge snippets.

Suggested fields:

```text
entity_id
category
text
data_json
origin          source | manual | deterministic | ai
source_id
confidence
created_at
last_seen_at
```

Examples:

```text
Project branch alias is "atlas".
Reviewer asked for an interface rather than the concrete implementation in PR #123.
Repository uses src/Action for application actions.
```

A reviewer comment from one PR should be stored as an observation, not automatically promoted into a universal reviewer rule.

### source_snapshots

Raw or normalized evidence captured from an external/local source.

Examples:

```text
jira.issue
github.pull_request
github.review_comments
github.files
cli.stoker.stdout
cli.git.stdout
```

Suggested fields:

```text
provider
external_key
fetched_at
content_hash
payload_json/text
```

Re-fetching the same object should upsert the snapshot rather than create uncontrolled duplicates.

### interactions

Every entrypoint request.

Suggested fields:

```text
session_id
question
resolved_intent
confidence
entity_ids
context_snapshot
output
provider_used
started_at
finished_at
```

This is the user-visible history and the audit trail explaining why a result was produced.

---

## 6. Symbol extraction

Run symbol extraction before intent detection.

Initial extractors should cover:

### Jira

Recognise:

```regex
\b[A-Z][A-Z0-9]+-\d+\b
```

and configured Jira browse URLs.

Produce:

```json
{
  "type": "jira_ticket",
  "key": "DEMO-1042"
}
```

### GitHub

Recognise:

```text
https://github.com/:owner/:repository/pull/:number
```

Produce owner, repository and PR number.

Also recognise repository URLs.

### Registered CLI tools

If the first token is a configured tool alias:

```text
stoker list atlas-demo
git status
codex ...
```

produce a CLI symbol immediately.

### Known aliases

Run remaining noun-like tokens through the aliases table.

This means `atlas-demo` can resolve to a project, site or both without requiring an AI model.

---


## 6A. Multi-intent planning

A query is not required to resolve to one intent.

The parser must be able to produce an ordered plan:

```text
question
↓
symbols
↓
0..n intent matches
↓
dependency/order resolution
↓
shared context requirements
↓
execution plan
```

Example:

```text
Before I start DEMO-1042, show me the ticket details, create a branch name and use stoker to list atlas-demo.
```

should resolve approximately to:

```json
{
  "symbols": [
    {"type": "jira_ticket", "key": "DEMO-1042"},
    {"type": "project_or_site", "key": "atlas-demo"},
    {"type": "tool", "key": "stoker"}
  ],
  "plan": [
    {"intent": "ticket_details"},
    {"intent": "branch_name", "depends_on": ["ticket_details"]},
    {"intent": "cli.stoker"}
  ]
}
```

The planner must deduplicate shared enrichment.

For example, `ticket_details` and `branch_name` both require `DEMO-1042`. Jira should be fetched/resolved once and the resulting ticket/project context shared between both operations.

### Intent detection is position-independent

Registered tool names, Jira symbols, GitHub PR URLs and action phrases may occur anywhere in the sentence.

The following are all equivalent Stoker signals:

```text
stoker list atlas-demo
use stoker to list atlas-demo
can you check atlas-demo using stoker?
before starting the ticket, run stoker for atlas-demo
```

Do not build routing around `startsWith("stoker ")`.

The deterministic parser should work from extracted symbols plus action phrases across the whole request.

### Planner responsibilities

The planner should:

1. extract every recognizable symbol;
2. collect every sufficiently confident intent match;
3. resolve conflicts where two intents are mutually exclusive;
4. determine dependencies/order where one intent needs another result;
5. merge duplicate context requirements;
6. produce one inspectable plan;
7. use AI classification only for unresolved portions of the request.

A mixed request can contain both deterministic and ambiguous clauses. The deterministic portions should remain resolved locally; only the unresolved clause should need AI assistance.


## 7. Intent architecture

An intent should be a small module, not a generic workflow definition.

Example interface:

```ts
export interface IntentDefinition {
    id: string;
    description: string;
    examples: string[];

    match(input: IntentMatchInput): IntentMatch | null;

    enrich?(
        context: IntentContext
    ): Promise<IntentContext>;

    execute(
        context: IntentContext
    ): Promise<IntentResult>;
}
```

Static registration is preferable initially:

```ts
export const intents = [
    codeReviewIntent,
    startTicketIntent,
    ticketDetailsIntent,
    branchNameIntent,
    cliToolIntent,
    generalQueryIntent,
];
```

Do not build dynamic package loading until there is an actual need for third-party plugins.

### Initial intent set

| Intent | Example | Behaviour |
|---|---|---|
| `code_review` | `review github.../pull/42` | Fetch fresh PR context, linked ticket and relevant project/reviewer knowledge; compile review prompt |
| `start_ticket` | `I'm starting DEMO-1042` | Fetch fresh Jira ticket, map project/repository, compile implementation prompt |
| `ticket_details` | `show details about DEMO-1042` | Prefer local knowledge first; optionally refresh |
| `branch_name` | `create a branch name for DEMO-1042` | Resolve ticket/project naming rules and return branch name |
| `cli_tool` | `stoker list atlas-demo` | Validate against registered tool/action, execute read command and remember result |
| `knowledge_query` | `what do we know about example-project-beta` | Search local entities/facts/interactions |
| `general_query` | `what is the weather like in Shanklin` | Delegate to configured general provider |

Future intents can include:

```text
prepare_pr
summarise_ticket
review_feedback
stage_ticket
find_related_work
explain_project
compare_implementation
open_repository
git_status
```

---

## 8. Intent matching

Use a score-based deterministic router.

Example hierarchy:

```text
100 explicit registered command syntax
100 explicit PR/ticket URL + direct operation wording
95  entity symbol + strong verb matcher
85  strong intent phrase + resolved local entity
70  weaker heuristics
<70 ask AI classifier if configured
```

The router/planner output should be inspectable:

```json
{
  "plan": [
    {
      "intent": "code_review",
      "confidence": 1,
      "matched_by": [
        "github_pull_request_url",
        "phrase:code review"
      ]
    }
  ],
  "shared_symbols": []
}
```

The UI should expose this in a small route/details area. If the app did something surprising, the user can immediately see why.

---

## 9. AI fallback

Define one internal provider contract:

```ts
interface AssistantProvider {
    classify?(input: ClassificationInput): Promise<Classification>;
    complete(input: CompletionInput): Promise<Completion>;
}
```

Implementations:

```text
NoneProvider
OpenAIProvider
CommandProvider
```

`CommandProvider` supports Codex or another configured executable by writing the request to stdin and capturing stdout.

The intent layer does not care which provider is active.

### Important behaviour

OpenAI should not be required to generate every work prompt.

For known intents the local prompt compiler can produce the full prompt deterministically from:

```text
request
entities
source evidence
remembered facts
matched rules
intent template
```

AI can optionally:

- reduce or summarise oversized Jira/PR context;
- classify unknown requests;
- shorten branch slugs;
- answer general questions;
- improve a generated prompt if explicitly enabled.

This makes OpenAI genuinely optional.

For requests requiring current external information, such as weather, the general provider must have an explicitly configured current-information/search capability. A plain model completion should not pretend its stored model knowledge is current.

---

## 10. Jira integration

Create a narrow Jira client rather than spreading Jira calls through intents.

Suggested API:

```ts
jira.getIssue(key)
jira.getComments(key)
jira.getLinkedIssues(key)
jira.getProject(key)
jira.refreshIssue(key)
```

Normalize Jira data into internal source records.

For a ticket, gather when available:

```text
key
summary
description
status
issue type
project
reporter
creator
assignee
priority
labels
components
parent / epic
comments
linked issues
attachment metadata
configured custom fields
updated timestamp
```

Custom fields should be mapped through configuration rather than hardcoded globally because Jira instances differ.

### Refresh rules

For `start_ticket`, fetch Jira fresh.

For `ticket_details`, show local information immediately and expose whether it is stale. Refresh can happen automatically based on a small configured freshness policy or through an explicit Refresh action.

---

## 11. GitHub integration

Create a narrow GitHub client.

Suggested API:

```ts
github.getPullRequest(ref)
github.getPullRequestFiles(ref)
github.getPullRequestReviews(ref)
github.getPullRequestReviewComments(ref)
github.getIssueComments(ref)
github.getPullRequestCommits(ref)
github.getRepository(ref)
```

For a code-review request, gather:

```text
PR title
body
author
state
base/head branches
repository
changed files
diff/patch content where available
commits
reviewers
reviews
review comments
issue comments
linked Jira keys from title/body/branch/commits
```

Normalize identities rather than relying on display name matching.

Example:

```text
GitHub account demo-reviewer
Jira account 5570...
```

remain separate provider identities and can later be explicitly linked with a symmetric `same_person_as` relationship. Person views show the confirmed identities in both directions while retaining each provider's canonical key, source evidence and freshness.

Do not automatically merge people simply because names are similar.

---

## 12. Project resolution

Projects are the primary long-lived scope.

A project can contain:

```json
{
  "name": "Atlas Demo Store",
  "aliases": ["atlas-demo", "atlas"],
  "jira_projects": ["DEMO"],
  "github_repositories": [
    "example-org/example"
  ],
  "local_paths": [
    "/path/to/repository"
  ],
  "branch_alias": "atlas",
  "sites": [
    "atlas-demo"
  ]
}
```

Project resolution order:

1. existing explicit entity relationship;
2. configured Jira project mapping;
3. configured GitHub repository mapping;
4. known aliases;
5. strong relationship inferred from linked Jira/PR evidence;
6. unresolved project candidate.

When an unknown GitHub repository is first encountered, create the repository entity immediately. It can initially belong to an automatically created project candidate and later be merged/linked through the UI.

---

## 13. Remembering PRs, people and review feedback

For the first Example Project Beta code review, the ingestion flow might create:

```text
project: Example Project Beta
repository: example-org/example-project-beta
pull_request: #142
ticket: DEMO-3001
person: PR author
person: Reviewer Two
person: reviewer B
```

Then relationships:

```text
PR #142 → repository
repository → Example Project Beta
PR #142 → DEMO-3001
PR #142 → authored by person A
review comment 1 → authored by person B
```

Review feedback is retained as source evidence and optionally as a concise observation.

On the next Example Project Beta request, the context compiler can retrieve relevant prior observations without embedding every old PR.

### Promotion of knowledge

Keep this lightweight:

```text
source observation → remembered observation → optional prompt rule
```

Do not let an AI-generated inference automatically become a permanent coding rule.

The UI can later offer:

```text
Promote to project rule
Promote to reviewer note
Dismiss
Edit
```

but manual rule creation is sufficient for the first version.

---

## 14. Prompt-rule system

This is how special Atlas Demo Store/Example Project Beta-specific behaviour should be injected.

Store rules as Markdown with small frontmatter.

Example:

```md
---
id: atlas-code-review
intents:
  - code_review
projects:
  - atlas-demo
priority: 100
enabled: true
---

When reviewing Atlas Demo Store code:

- Check whether the implementation follows existing Atlas Demo Store conventions before suggesting abstractions.
- Prefer a minimal change over introducing a new subsystem.
- Inspect existing neighbouring implementations before recommending a new pattern.
```

Possible scopes:

```text
global
intent
project
repository
person/reviewer
tool
```

Possible conditions should initially remain deliberately simple:

```text
intents
projects
repositories
people
priority
enabled
```

Do not create a general expression language.

### Rule selection

A code review of a Atlas Demo Store PR might compile:

```text
global/base.md
intents/code-review.md
projects/atlas-demo.md
repositories/example-org-atlas-demo.md
people/reviewer-x.md
```

matched rules are shown in the result UI.

---

## 15. Prompt compiler

Use one structured internal context envelope.

Example:

```ts
interface ContextEnvelope {
    request: UserRequest;
    intent: ResolvedIntent;
    entities: Entity[];
    evidence: SourceRecord[];
    facts: Fact[];
    rules: PromptRule[];
    previousInteractions: InteractionSummary[];
    toolResults: ToolResult[];
}
```

Then each intent renders this into a prompt.

Recommended output sections:

```text
Task
Resolved work item
Fresh source context
Relevant local knowledge
Project/repository rules
Known reviewer observations
Constraints
Expected output
MCP instructions
```

Do not include empty sections.

### Context budget

The compiler should own context size.

For example:

```text
ticket: full summary/description + important comments
PR: metadata + changed-file/diff context
project: small durable facts
reviewer: only observations relevant to this intent/repository
history: only recent interactions linked to current entities
rules: all matching explicit rules
```

If a source is too large, first trim deterministically. AI summarisation is optional and should be labelled as derived.

---

## 16. Branch naming

Branch naming should mostly be deterministic.

Project configuration can define:

```text
{ticket}-{projectAlias}-{slug}
```

Example:

```text
DEMO-1042-atlas-cache-catalog-lookups
```

Algorithm:

1. resolve Jira ticket;
2. get ticket summary;
3. resolve project;
4. obtain project branch alias if configured;
5. slugify the meaningful ticket summary;
6. trim stop words/noise;
7. enforce maximum configured length;
8. return branch name.

AI can optionally improve an awkward slug, but should not be required.

---

## 17. CLI tool registry

CLI support should be configuration-driven but deliberately constrained.

Example tool definition:

```json
{
  "id": "stoker",
  "label": "Stoker",
  "command": "stoker",
  "aliases": ["stoker"],
  "actions": {
    "list": {
      "mode": "read",
      "args": ["list", "{site}"],
      "parameters": {
        "site": {
          "pattern": "^[a-zA-Z0-9._-]+$"
        }
      }
    }
  }
}
```

Execution:

```ts
spawn(command, args, {
    shell: false,
    cwd: allowedWorkingDirectory
});
```

Never execute:

```ts
exec(userInput)
```

### Read/write modes

Each action is marked:

```text
read
write
dangerous
```

Read operations can be allowed automatically.

Write/dangerous operations require a visible confirmation/action button.

### Parsers

Do not build a parser DSL.

Each tool can initially return plain stdout/stderr and preserve that as a source snapshot.

If a tool has structured JSON output, use it.

If a specific tool needs custom normalization, add a small adapter module:

```text
src/integrations/cli/stoker.ts
src/integrations/cli/git.ts
```

The configuration still controls executable/action safety.

---

## 18. Stoker example

Input:

```text
stoker list atlas-demo
```

Flow:

```text
tool prefix "stoker" detected
↓
action "list" recognised
↓
symbol "atlas-demo" extracted
↓
existing project/site aliases resolved
↓
arguments validated
↓
stoker executed locally
↓
stdout captured
↓
source snapshot stored
↓
project/site entities updated where parser can identify them
↓
interaction linked to Atlas Demo Store
```

Later:

```text
what do we know about atlas-demo staging?
```

can retrieve the saved Stoker evidence along with the project entity.

Tool evidence should have freshness timestamps so the UI can distinguish historical information from a current tool query.

---


## 18A. Environment-owned integrations and app-owned settings

Jira, GitHub and OpenAI are process/environment configuration.

They are not content settings and are never CRUD-managed by the application.

Hard requirements:

```text
.env owns credentials
UI owns status only
no secret value display
no credential edit forms
no credential persistence in SQLite
```

The landing-page footer should show a small connection strip:

```text
● Jira
● GitHub
● OpenAI
● MCP
```

Use a green dot for healthy/available and a red dot for unavailable/not configured.

The Settings page is reserved for application-owned behaviour/content such as:

```text
content/default preferences
memory/freshness preferences
data/export
development/mock diagnostics
MCP setup link
future appearance/theme options
```

### CSS/theme constraint

Build the UI from semantic CSS custom properties from the beginning.

Example:

```css
:root {
    --bg: ...;
    --surface: ...;
    --text: ...;
    --muted: ...;
    --border: ...;
    --accent: ...;
}
```

Components should consume tokens rather than hard-coded theme-specific colours.

A future theme should be implementable by changing a root attribute/class and variable set, for example:

```html
<html data-theme="light">
```

Do not introduce a CSS framework or theme engine merely to prepare for this.

---

## 19. MCP design

MCP is a **first-class application interface**, not an optional read-only helper.

It is the contract that allows Codex CLI, Codex in an editor, or another MCP-capable client to use Scout even when the web UI has been bypassed.

The same application services must power both the UI and MCP.

### MCP lifecycle

A well-behaved Codex session should follow this pattern:

```text
task starts
↓
context.build
↓
work
↓
missing knowledge?
  → memory.search / context.resolve
↓
durable discovery?
  → memory.add_fact / memory.link / memory.upsert
↓
configuration needs changing?
  → intents/tools/rules CRUD through MCP
↓
task finishes
  → interactions.record
```

This creates a two-way relationship:

```text
Scout → Codex
    scoped context

Codex → Scout
    durable discoveries / relationships / configuration updates
```

### Recommended MCP surface

Keep the tools small and schema-driven.

#### Context

```text
context.build
context.resolve
context.trace
```

`context.build` is the primary task entrypoint.

Example:

```json
{
  "query": "Implement DEMO-1042",
  "cwd": "/local/repository/path",
  "refresh": "auto"
}
```

Response:

```json
{
  "plan": [],
  "entities": [],
  "facts": [],
  "rules": [],
  "evidence": [],
  "suggested_branch": "DEMO-1042-atlas-cache-catalog-lookups",
  "instructions": "..."
}
```

`context.resolve` exists for recovery when Codex encounters a symbol/entity that was not in the initial context. It can use existing aliases and configured external integrations to resolve/fetch the missing item.

#### Memory / knowledge CRUD

```text
memory.search
memory.get
memory.upsert
memory.add_fact
memory.update_fact
memory.remove_fact
memory.link
memory.unlink
```

Codex should write back **durable** discoveries, not transient implementation chatter.

Every Codex-originated fact should retain provenance such as:

```text
origin: agent
client: codex
session/task reference
evidence/reference where available
```

#### Projects/tickets/PR/people

```text
projects.get
projects.list
tickets.get
pull_requests.get
people.get
entities.get
entities.list_links
```

#### Intents CRUD

```text
intents.list
intents.get
intents.create
intents.update
intents.enable
intents.disable
intents.validate
intents.test
```

#### Rules CRUD

```text
rules.list
rules.get
rules.create
rules.update
rules.enable
rules.disable
rules.validate
rules.test
```

#### Tool registry CRUD and execution

```text
tools.list
tools.get
tools.create
tools.update
tools.enable
tools.disable
tools.validate
tools.test
tools.run
```

New executable tool registrations created through MCP should default to **disabled** until:

```text
schema validation passes
adapter exists
mock fixture exists
contract tests pass
```

Read/write/dangerous tool execution still follows the tool safety policy.

#### Interaction write-back

```text
interactions.record
interactions.get
```

A finished Codex task should be able to record:

```text
what was requested
entities touched
important decisions
durable discoveries added
result summary
```

### Recovery behaviour when the Router UI was bypassed

Codex should not depend on the user having started work through the Scout prompt box.

For example, if the user opens Codex directly and says:

```text
work on DEMO-1042
```

Codex should call:

```text
context.build("work on DEMO-1042")
```

If Codex later discovers an undocumented project convention, it can call:

```text
memory.add_fact(...)
```

If it encounters a project/repository/site that Scout does not know yet, it should:

```text
memory.search
→ context.resolve where possible
→ memory.upsert/link if the new identity is confirmed
```

This allows the knowledge base to recover and continue growing regardless of which entrypoint the user chose.

### Minimal AGENTS.md

A repository only needs a small instruction such as:

```md
Use the Scout MCP server for task/project context.

At the start of substantial work, call `context.build` with the user's task and current working directory.

If relevant context appears to be missing, search/resolve it through Scout rather than silently assuming it does not exist.

Write back durable project knowledge, useful relationships and reviewer/project conventions when they are discovered.

When changing Scout intents, rules or tool registrations, use the MCP CRUD/validation/test tools so the Scout remains the canonical store.
```

Project knowledge remains outside `AGENTS.md`.

### MCP setup UI and documentation

The application must have a dedicated **MCP** page containing:

```text
server status
stdio command/path
exposed capability summary
connection test
Codex/VS Code setup instructions
write-back behaviour
```

The application should ship `docs/MCP.md`.

The UI and documentation should use the same setup information so they cannot drift.

Initial setup should prefer showing/copying client configuration rather than automatically editing third-party configuration files.

A local command can expose the same information:

```text
scout mcp --stdio
scout mcp config
scout mcp doctor
```

Keep this simple; no separate MCP daemon is required.

---

## 20. UI architecture

The interface should be request-led.

### Landing page

Show only:

```text
small app identity/status
"What would you like to do?"
large input
Run button

small links:
Knowledge
Intents
Tools
Rules
History
Settings
```

Optionally show a few subtle recent/known context counters.

Do not begin with a dashboard full of project cards.

### Result page

The submitted request remains visible at the top.

Then show:

```text
detected intent
routing confidence
resolved entities
main output
```

The result determines what else appears.

For a code review:

```text
PR
repository/project
author/reviewers
linked Jira item
generated prompt
relevant rules
memory update
```

For a branch name:

```text
ticket
project
branch-name result
Copy button
```

For Stoker:

```text
tool/action
resolved site/project
stdout/result
remembered entities
```

For a general query:

```text
provider used
answer
```

### Main result actions

Depending on intent:

```text
Copy prompt
Run with Codex
Open in editor
Refresh sources
Inspect context
Remember note
Promote rule
```

Only display actions that are meaningful for that result.

### Follow-up

After a result, keep a small `Continue this request…` input.

The current session keeps its already-resolved entities and source context, so:

```text
Do a code review of PR #42
```

followed by:

```text
focus more on the feedback Reviewer One left
```

does not need to rediscover the PR/project/reviewer.

The follow-up is still stored as a separate interaction linked to the same session.

---

## 21. Supporting pages

### Knowledge

Entity-centric browser:

```text
Projects
Tickets
Pull requests
People
Repositories
Sites
```

Search should use aliases and SQLite FTS.

An entity page shows:

```text
aliases
relationships
facts
recent source snapshots
related interactions
manual notes
```

### Intents

Show:

```text
intent name
examples
enabled state
matcher information
prompt template/rules
recent matches
```

This is primarily for understanding and extending the router.

### Tools

Show:

```text
configured executable
detected path
supported actions
read/write classification
test button
last run
```

### Rules

List scoped prompt fragments and make them editable.

### History

Chronological interaction list with:

```text
question
intent
entities
provider/tool used
output
```

### Settings

Settings contain only app-owned content and behaviour.

Suggested sections:

```text
Content & defaults
Memory & source freshness
Data/export
Development & mocks
MCP setup link
Appearance/themes (later)
```

Jira, GitHub and OpenAI settings are not editable here. Their health is shown as read-only status because credentials/configuration come from `.env`.

---


## 21A. Knowledge drill-down and navigation depth

Knowledge is not a flat search page. It is an entity browser that may be three or four levels deep.

Required navigation pattern:

```text
Knowledge
→ Projects
→ Atlas Demo Store
→ Linked tickets
→ DEMO-1042
```

or:

```text
Knowledge
→ People
→ Reviewer One
→ Review observations
→ Source PR/comment
```

Every level must:

- use a visible breadcrumb;
- preserve a clear route back to the previous collection/entity;
- expose bidirectional linked records;
- avoid losing the user's current knowledge scope;
- keep entity identity visible while drilling into deeper relationships.

Collection pages should use the presentation that best fits the entity type:

```text
projects       table/list
tickets        table
people         directory or table
pull requests  table
repositories   table
sites          table
```

The first implementation can use tables consistently for development speed. A people directory/card layout can be added later without changing the underlying entity APIs.

Entity detail pages should show:

```text
canonical identity
aliases
core fields
source freshness
durable facts
linked entities
recent interactions
source snapshots
manual notes
```

Relationship navigation must work in both directions. A ticket can navigate to its project/person/PR; the project/person/PR pages can navigate back to the ticket.

The web UI should treat the knowledge graph as the navigation model rather than hardcoding one fixed hierarchy.

---

## 21B. Managed Intents, Tools and Rules

Intents, tools and rules are user-manageable application configuration and require CRUD.

All three management areas should share the same UX pattern:

```text
list
→ view/edit
→ simple editor
→ optional advanced editor
→ validate
→ save
→ enable/disable
```

Deletion should be soft/confirmable where the record has usage history. Disabling is preferred for normal operation.

Each management list should expose lightweight usage statistics, for example:

```text
enabled/disabled count
number of runs/matches
last used
created manually vs assisted
```

### Intents

An intent editor should provide a simple guided form for:

```text
name
enabled state
match description
phrases/patterns
required/optional symbols
ordered steps
context requirements
output type
```

Advanced mode may expose the complete structured definition.

### Tools

A tool editor must represent tool depth without requiring the user to hand-author implementation internals for the common case.

Core fields:

```text
name
enabled state
type:
  cli
  http/web
  local adapter
mode:
  read
  write
  dangerous
inputs and validation
capabilities/actions
adapter implementation
timeouts/limits where relevant
```

Example webpage tool:

```text
input: URL
validation: HTTPS URL
mode: read
adapter: webpage
output: normalized readable text + source metadata
```

Tools remain explicit adapters. The management UI must not turn arbitrary generated configuration into unrestricted shell or network access.

### Rules

Rules require CRUD for:

```text
name/id
enabled state
scope
target
matching conditions
priority
prompt fragment
```

The simple editor covers normal changes; advanced mode exposes the Markdown/frontmatter definition.

---

## 21C. Intelligence helper for configuration

The application should contain one reusable **configuration intelligence helper** used by Intents, Tools and Rules.

Purpose:

```text
plain-English behaviour
↓
AI proposes structured configuration
↓
local validation
↓
human review/edit
↓
explicit save
```

Example intent request:

```text
"When I ask to prepare a PR for review, gather the ticket and project context,
then make me a checklist."
```

The helper proposes:

```text
intent id
match phrases/symbols
required enrichment
ordered steps
output type
suggested prompt rules
```

Example tool request:

```text
"Add a tool that can look up a webpage from a URL."
```

The helper proposes a safe structured tool such as:

```text
type: http
mode: read
input: url
allowed protocols: https
timeout
response-size limit
normalizer: readable text
```

Example rule request:

```text
"For Atlas Demo Store code reviews always inspect neighbouring implementations before
suggesting a new abstraction."
```

The helper proposes the matching project/intent scope and prompt fragment.

### Safety/complexity boundary

The AI helper does **not** dynamically write arbitrary application code and activate it.

It produces a draft within an existing schema.

If a new tool requires an adapter that does not exist, the UI should explicitly report:

```text
Configuration is valid, but adapter implementation is required.
Suggested adapter: src/integrations/tools/webpage.ts
```

This maintains simple development and prevents an AI-assisted builder from becoming a runtime plugin/code-generation platform.

The initial implementation should use the same helper service for all configuration types:

```text
ConfigAssistant.proposeIntent()
ConfigAssistant.proposeTool()
ConfigAssistant.proposeRule()
```

These can share one underlying provider and validation pipeline.

---

## 22. Suggested codebase

Keep the tree shallow. The exact filenames may evolve, but do not create a directory hierarchy merely to mirror conceptual layers.

```text
scout/
├── package.json
├── tsconfig.json
├── .env.example
├── README.md
├── docs/
│   ├── MCP.md
│   └── DEVELOPMENT.md
├── src/
│   ├── main.ts              # CLI/process entrypoint
│   ├── app.ts               # creates shared Scout services
│   ├── config.ts            # .env + local paths
│   │
│   ├── db/
│   │   ├── database.ts
│   │   └── migrations.ts
│   │
│   ├── core/
│   │   ├── query.ts         # query pipeline
│   │   ├── symbols.ts       # Jira/GitHub/tool/alias extraction
│   │   ├── planner.ts       # multi-intent planning
│   │   ├── context.ts       # context retrieval/budgeting
│   │   └── prompts.ts       # prompt compilation
│   │
│   ├── memory/
│   │   ├── store.ts         # entities/facts/links/interactions
│   │   └── search.ts        # aliases + FTS
│   │
│   ├── intents/
│   │   ├── service.ts       # CRUD/matching/validation
│   │   └── builtins.ts      # initial intent definitions/handlers
│   │
│   ├── integrations/
│   │   ├── jira.ts
│   │   ├── github.ts
│   │   └── ai.ts
│   │
│   ├── tools/
│   │   ├── service.ts       # registry + CRUD + safety
│   │   ├── runner.ts        # spawn(shell:false), HTTP helper
│   │   └── adapters/        # only adapters that genuinely need code
│   │       ├── git.ts
│   │       └── stoker.ts
│   │
│   ├── rules/
│   │   └── service.ts
│   │
│   ├── assistant/
│   │   └── config-helper.ts # AI-assisted intent/tool/rule drafts
│   │
│   ├── mcp/
│   │   └── server.ts
│   │
│   └── web/
│       ├── server.ts
│       ├── routes.ts
│       ├── views/
│       └── public/
│           ├── app.css
│           ├── app.js
│           └── assets/
│
├── rules/                   # user-editable Markdown rules
├── tests/
│   ├── fixtures/
│   │   ├── jira/
│   │   ├── github/
│   │   └── tools/
│   ├── core/
│   ├── integrations/
│   ├── mcp/
│   └── ui/
└── scripts/
    └── fixture-capture.ts
```

A module may contain several related functions. Do not create one class/file per operation unless the file becomes unwieldy.

Dependency direction stays simple:

```text
Web routes ─┐
            ├─> shared Scout services -> database / integrations / tools
MCP server ─┘
```

The web UI and MCP server must never reimplement the same business logic.

---

## 23. Query service

There should be one application entrypoint used by both HTTP and MCP.

Conceptually:

```ts
class QueryService {
    async run(input: QueryInput): Promise<QueryResult> {
        const symbols = symbolExtractor.extract(input.text);

        const route = await intentRouter.resolve({
            text: input.text,
            symbols,
        });

        let context = await contextBuilder.initialise({
            input,
            symbols,
            route,
        });

        context = await route.intent.enrich?.(context) ?? context;

        await ingestionService.remember(context.evidence);

        context = await contextBuilder.compile(context);

        const result = await route.intent.execute(context);

        await interactionRepository.record({
            input,
            route,
            context,
            result,
        });

        return result;
    }
}
```

This service is the heart of the application.

---

## 24. Example: PR code review

Input:

```text
Do a full code review of https://github.com/example-org/sample-storefront/pull/42
```

### Routing

Extract:

```text
GitHub repository: example-org/sample-storefront
PR: 42
```

Match:

```text
intent: code_review
reason: explicit PR + "code review"
```

### Enrichment

Fetch fresh:

```text
PR metadata
changed files/diff
reviews
review comments
issue comments
commits
repository information
```

Extract Jira keys from:

```text
PR title
PR body
branch name
commit messages
comments
```

Fetch linked Jira issue where found.

### Memory

Upsert:

```text
repository
project
PR
ticket
author
reviewers
review comments/source observations
relationships
```

### Context

Load:

```text
project facts
repository facts
related reviewer observations
code-review rules
project/repository-specific rules
```

### Output

Return a generated prompt intended for Codex/VS Code.

The prompt can instruct Codex to use MCP for further local repository/project knowledge instead of embedding everything in one huge prompt.

---

## 25. Example: start Jira ticket

Input:

```text
I am about to start working on DEMO-1042
```

Route:

```text
start_ticket
```

Fetch fresh Jira issue.

Resolve:

```text
ticket → Jira project → internal project → configured local repository
```

Build branch name:

```text
DEMO-1042-atlas-cache-catalog-lookups
```

Compile:

```text
ticket description
acceptance criteria/comments
linked work
project rules
repository facts
recent related tickets
branch naming rule
```

Output a work-start prompt.

---

## 26. Example: local ticket lookup

Input:

```text
show details about DEMO-1042
```

This is meaningfully different from `start_ticket`.

Behaviour:

1. resolve ticket from memory;
2. show remembered ticket/project/relationships immediately;
3. display source freshness;
4. optionally refresh Jira;
5. do not require AI.

This demonstrates that the system is a knowledge interface, not merely an API wrapper.

---

## 27. Example: unknown/general request

Input:

```text
what is the weather like in Shanklin
```

No work symbol or registered action is found.

Route:

```text
general_query
```

Then:

```text
configured general provider
```

No project/Jira/GitHub knowledge should be injected unless the user explicitly references it.

The interaction can still be retained in history, but it does not need to create durable work entities.

---

## 28. Session memory

A session is the short-lived conversational context around one piece of work.

Example:

```text
1. Review PR #42
2. Focus on the feedback left by Reviewer One.
3. Create a concise version I can paste into Codex.
```

Steps 2 and 3 inherit the resolved PR/project/ticket/people from the current session.

Across sessions, the application uses durable memory rather than blindly inheriting previous conversation context.

This separation prevents accidental cross-project contamination.

---

## 29. Search

SQLite FTS5 is enough for the first implementation.

Index:

```text
entity names
aliases
fact text
interaction questions
interaction outputs
selected source summary text
```

A local knowledge request:

```text
what do we know about example-project-beta catalog reviews?
```

can combine:

1. alias/entity matching;
2. graph relationships;
3. FTS results;
4. optional AI synthesis after retrieval.

Do not introduce embeddings until actual FTS/search failures justify them.

---

## 30. Security and local-only boundaries

Hard requirements:

```text
HTTP bind: 127.0.0.1 only
no telemetry
no CDN assets
no hosted database
no unsolicited external requests
external integrations opt-in
secrets never included in generated prompts
shell:false for subprocesses
explicit executable registry
argument validation
write/dangerous CLI confirmation
local data export/delete controls
```

A provider should declare whether it transmits content externally.

The UI should make this visible:

```text
Local only
Jira request
GitHub request
OpenAI request
Local CLI
```

This is particularly important for code-review context, where diffs may contain confidential code.

---


## 30A. Mock-first development and testing contract

Development must be safe against live work systems.

The default development/test path uses mocks and fixtures.

```text
npm run dev
    → mock integrations

npm test
    → mocks only

npm run dev:live
    → explicit live integration mode

npm run start
    → compiled live integration mode

npm run start:fixture
    → compiled fixture integration mode
```

Exact command names may differ, but the boundary must remain explicit.

### Fixture workflow

When implementing or extending Jira/GitHub/Stoker behaviour:

```text
1. Explicitly inspect a small piece of live read-only data.
2. Capture/sanitize it into a fixture.
3. Develop against the fixture.
4. Add contract tests for normalization/routing/output.
5. Add UI coverage.
6. Optionally run an explicit live read-only smoke test.
```

A helper command can make fixture capture consistent:

```text
scout fixture capture jira DEMO-1042
scout fixture capture github example-org/repository#42
scout fixture capture stoker atlas-demo
```

Fixture capture must be explicit and read-only.

It should strip credentials and obviously sensitive transport metadata before committing fixtures.

Do not execute live write actions merely to create test data.

### Dependency injection, not a mocking framework

Keep integrations behind small interfaces and inject implementations:

```text
JiraClient
  ├── LiveJiraClient
  └── FixtureJiraClient

GitHubClient
  ├── LiveGitHubClient
  └── FixtureGitHubClient

ToolRunner
  ├── LiveToolRunner
  └── FixtureToolRunner
```

This is enough for the initial app. Do not introduce a complex service container.

### Required tests for an intent

Every intent should have:

```text
positive match examples
negative/non-match examples
multi-intent coexistence examples where relevant
fixture-backed enrichment
expected context requirements
expected resulting plan
expected generated prompt/result/action
```

For deterministic prompts, use focused golden/snapshot assertions where useful.

Do not snapshot huge volatile source payloads. Assert stable prompt sections and semantics.

### Required tests for a tool

Every tool/action should have:

```text
valid input cases
invalid/rejected input cases
fixture result
normalized output
expected command + exact argument array for CLI tools
shell:false invariant
read/write/dangerous policy
timeout/failure behaviour
```

The test must verify the **action that would run**, not merely that the tool matcher fired.

### Required tests for rules

Test:

```text
matching scope
non-matching scope
priority/order
prompt injection result
disable behaviour
```

### MCP tests

MCP is part of the application's public contract.

Test:

```text
context.build result
memory CRUD
entity links
intent CRUD + validate/test
rule CRUD + validate/test
tool CRUD + validate/test
Codex-style recovery/write-back flow
```

MCP tests should use the same mock integrations as the HTTP application.

### UI tests

Use Playwright for a small number of end-to-end flows:

```text
landing → query → multi-intent result
Knowledge → collection → entity → linked entity → breadcrumb back
add/edit intent → mock test → save
add/edit tool → validate → mock test → remains disabled if adapter/test missing
add/edit rule → test matching → save
MCP setup page → connection/status UI
```

Keep UI tests focused on critical workflows rather than trying to test every CSS detail.

### AI-assisted configuration tests

When the intelligence helper proposes an intent/tool/rule:

```text
AI output
↓
schema parse
↓
validation
↓
mock test generation/selection
↓
human review
↓
save
```

AI output is never trusted directly.

Tests should prove malformed or unsafe proposed configurations are rejected.

### Codex development instruction

The eventual Codex build prompt must explicitly require:

- inspect live integrations only when necessary and read-only;
- create sanitized fixtures from representative live data;
- implement against fixtures;
- write tests before enabling new behaviours;
- use Scout MCP during development to record durable knowledge;
- keep the codebase simple and avoid infrastructure/framework expansion.

This mock-first contract is a core product requirement, not optional testing polish.

---


## 31. Development phases

### Phase 1 — local shell + test harness

Build:

```text
Node server
SQLite
landing UI
query history
entity/alias/fact/source schema
basic knowledge browser
fixture-backed integration interfaces
unit/contract test harness
Playwright smoke flow
```

No AI and no required live integration calls.

### Phase 2 — router

Build:

```text
symbol extraction
intent registry
code_review
start_ticket
ticket_details
branch_name
knowledge_query
general fallback
```

Use fixtures before real integrations.

### Phase 3 — Jira and GitHub

Add live clients, normalization and ingestion **behind the same interfaces already exercised by fixture clients**.

Capture representative read-only fixtures first and keep live tests opt-in.

Acceptance point:

```text
PR URL → complete review prompt
Jira key → start-work prompt
Jira key → branch name
```

without AI.

### Phase 4 — project/rule context

Add:

```text
project mappings
rule Markdown
rule matching
context compiler
context trace UI
```

### Phase 5 — local tools

Add:

```text
safe CLI runner
tool registry/settings
Git adapter
Stoker adapter
tool source snapshots
```

### Phase 6 — MCP

Expose context, memory, entity, intent, rule and tool CRUD services through MCP.

Make `context.build` the primary Codex entrypoint and implement the recovery/write-back lifecycle.

Ship the MCP setup UI and `docs/MCP.md`.

### Phase 7 — optional AI

Add:

```text
OpenAI provider
command/Codex provider
unknown-intent classifier
general query handling
optional summarisation
```

### Phase 8 — polish

Add:

```text
entity merge
source freshness controls
export/backup
manual rule promotion
better history/session view
small diagnostics page
```

---

## 32. MVP acceptance criteria

The first genuinely useful version is complete when all of the following work:

1. The app runs entirely on localhost with one command.
2. GitHub PR URLs are detected without AI.
3. Jira keys/URLs are detected without AI.
4. `code_review` gathers PR/review/ticket context and creates a usable Codex prompt.
5. `start_ticket` gathers Jira context and creates a usable implementation prompt.
6. `branch_name` returns a project-aware deterministic branch name.
7. `ticket_details` can retrieve remembered information without going to Jira first.
8. Projects, repositories, tickets, PRs and people persist in SQLite.
9. Repeated requests update existing entities rather than duplicating them.
10. Relationships between PRs, tickets, people, repositories and projects are visible.
11. Project/intent-specific prompt rules are injected and shown in the context trace.
12. A registered read-only CLI command can be run safely and its result remembered.
13. The MCP server can search memory and build scoped context.
14. OpenAI can be completely disabled.
15. Unknown requests can be delegated to a configured provider when one exists.
16. No arbitrary shell command can be produced from unvalidated user text.
17. The UI remains sparse before the first request.
18. Jira, GitHub and OpenAI credentials are loaded only from `.env` and cannot be edited/viewed in the UI.
19. The landing page shows read-only integration health using small status indicators.
20. MCP can write back durable facts/relationships and CRUD validated intents/rules/tool registrations.
21. Codex can call `context.build` directly when the Scout UI was bypassed and can recover missing context through MCP.
22. Development/test mode runs with fixture integrations and cannot accidentally call live integrations.
23. New intents have routing/output contract tests before activation.
24. New tools have exact action/argument tests plus fixture-backed result tests before activation.
25. Critical UI flows are covered by Playwright.
26. New executable tools created through MCP/UI remain disabled until their adapter and mock tests pass.
27. The CSS uses semantic variables so future themes do not require component rewrites.

---

## 33. Features intentionally excluded from the initial design

Do not initially add:

```text
multi-user support
remote login
cloud sync
workflow canvas
background agent swarm
vector database
plugin marketplace
message queue
Redis
Docker requirement
full IDE
built-in Git client UI
built-in Jira board
built-in GitHub replacement
autonomous deployment engine
```

Those are precisely the kinds of additions that would make this another oversized work system.

The application should remain an entrypoint and context router. Existing services and tools continue to do what they are good at.

---

## 34. Recommended first implementation target

The best first vertical slice is:

```text
input
↓
code_review / start_ticket / branch_name / ticket_details
↓
Jira + GitHub
↓
SQLite entity memory
↓
project rules
↓
compiled result
↓
Copy prompt
```

Then add Stoker and MCP.

This proves the central value proposition before adding AI or broader local command support.

### First demo data

Use these example routes in fixtures:

```text
Do a full code review of https://github.com/example-org/sample-storefront/pull/42

I am about to start working on DEMO-1042

create a branch name for DEMO-1042

show details about DEMO-1042

stoker list atlas-demo

what is the weather like in Shanklin
```

---

## 35. Final architectural principle

The application should optimise for:

```text
small input
→ rich scoped context
→ one useful result/action
```

not:

```text
everything the user has ever done
→ one giant AI prompt
```

The durable asset is the local entity/fact/evidence graph. Jira, GitHub, Stoker, Git, Codex and OpenAI are adapters around it.

That gives the user a single AI-shaped entrypoint without building another monolithic replacement for the tools already in the workflow.
