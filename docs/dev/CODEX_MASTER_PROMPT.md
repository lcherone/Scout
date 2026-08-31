# Scout — Master Codex Development Prompt

You are implementing **Scout**, a local-only AI context router and development-work entrypoint.

This file is the authoritative implementation brief. Read it completely before changing code.

Also read, in this order:

1. `ARCHITECTURE.md`
2. `docs/BRANDING.md`
3. `docs/DEVELOPMENT.md`
4. `docs/MCP.md`
5. `demo/index.html`
6. the relevant phase prompt under `codex/`

The phase prompts exist to control scope. They do not override this master brief. If a phase prompt conflicts with this document, this document wins.

---

## 1. Product definition

Scout is a **single-user, local-only developer tool**.

It provides one natural-language entrypoint for work and routes that request through local knowledge, Jira, GitHub, configured local tools, optional AI, and MCP.

The core job is:

```text
question
  ↓
extract symbols
  ↓
resolve one or more intents
  ↓
plan ordered operations
  ↓
gather only the context those operations need
  ↓
remember durable evidence and relationships
  ↓
apply scoped rules
  ↓
produce a useful result, prompt or explicit action
  ↓
record the interaction
```

Scout is **not**:

- a replacement for Jira;
- a replacement for GitHub;
- an IDE;
- a generic autonomous agent platform;
- a workflow automation product;
- a distributed service;
- a cloud application;
- a multi-user application;
- a plugin marketplace;
- a long-running agent swarm;
- an excuse to build abstractions that are not needed yet.

Scout should make the user's existing tools feel connected without recreating those tools.

---

## 2. The most important engineering constraint

Scout can be sophisticated in behaviour while remaining **boring in implementation**.

Prioritize, in this order:

1. correctness;
2. safety around local commands and external work systems;
3. development speed;
4. clear code that Codex can modify later;
5. low dependency count;
6. easy fixture-driven testing;
7. polish.

Do **not** optimize for hypothetical scale or theoretical purity.

### Hard simplicity rules

Use one Node.js application, one SQLite database and one server-rendered web UI.

Do not add any of these unless there is a concrete, demonstrated requirement that cannot be solved cleanly without them:

```text
React
Next.js
Vue SPA architecture
NestJS
GraphQL
ORM
Redis
Docker requirement
microservices
message queues
background worker infrastructure
event buses
service containers / dependency injection frameworks
vector databases
workflow DSLs
runtime plugin systems
repository/service/domain layers for every database table
generic agent frameworks
```

Use plain TypeScript modules and small functions/classes.

Apply the **rule of three** before extracting a generic abstraction. If there are only one or two cases, simple explicit code is preferable.

Do not create a file merely because an architectural pattern says a layer should exist. Split a module when the file is genuinely difficult to navigate.

When choosing between:

```text
clever reusable framework
```

and:

```text
an obvious 40-line function with tests
```

prefer the obvious function.

---

## 3. Required technical stack

Use the following unless there is a concrete incompatibility:

| Concern | Choice |
|---|---|
| Runtime | Node.js + TypeScript |
| HTTP | Express |
| Views | Nunjucks |
| Browser JS | small vanilla JS modules |
| Styling | plain local CSS |
| Database | SQLite via `better-sqlite3` |
| Validation | Zod |
| Environment | `dotenv` |
| HTTP clients | native `fetch` |
| CLI execution | `child_process.spawn`, always `shell: false` |
| Search | SQLite FTS5 |
| MCP | official MCP SDK |
| Unit/contract tests | Vitest |
| Critical UI tests | Playwright |
| Dev runner | `tsx` is acceptable |

There is no frontend framework requirement and there should be no frontend build pipeline unless a concrete need emerges.

All browser assets must be local. No CDN runtime dependencies.

---

## 4. Process and local-only boundaries

Scout must bind its HTTP server to `127.0.0.1`, not all interfaces.

Scout has no hosted backend and no telemetry.

The only outbound network calls are explicit configured integrations or configured tools, initially:

- Jira;
- GitHub;
- optional OpenAI;
- explicitly configured HTTP tools such as a future webpage lookup tool.

Local CLI tools execute on the user's computer.

Never send credentials to OpenAI, Codex prompts, logs or source snapshots.

---

## 5. Environment configuration

Jira, GitHub and OpenAI are configured only through `.env`.

Required shape should be approximately:

```dotenv
JIRA_BASE_URL=
JIRA_EMAIL=
JIRA_API_TOKEN=

GITHUB_TOKEN=

OPENAI_API_KEY=
OPENAI_MODEL=
```

OpenAI is optional.

These values:

- are not stored in SQLite;
- are not editable in the UI;
- are never displayed in the UI;
- are never returned through MCP;
- are never written to logs;
- are never embedded in prompts.

The UI may only show integration health:

```text
● Jira
● GitHub
● OpenAI
● MCP
```

A small green/red status dot is sufficient.

The landing footer is the main place for this status.

---

## 6. Local data layout

Use a predictable local application directory, defaulting to:

```text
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
│   ├── projects/
│   ├── repositories/
│   ├── intents/
│   ├── people/
│   └── tools/
├── cache/
└── logs/
```

Keep configuration files human-readable.

Do not create a large configuration framework. Use small schema-validated JSON files and Markdown rules.

When writing configuration files:

- validate before write;
- write atomically through temp file + rename;
- retain stable IDs;
- make backup/export straightforward.

---

## 7. UI and branding

The bundled `demo/index.html` is the visual/interaction reference.

The dark theme is the default and is important to the identity of Scout.

Use the bundled branding assets under `assets/`.

### Landing page

Before a request is submitted, the page should be intentionally sparse:

```text
small centred Scout logo

What would you like to do?

[ large prompt input                         ]
[                                             ]
                               [ Run ]

small examples / known counters

Knowledge · Intents · Tools · Rules · MCP · History · Settings
● Jira · ● GitHub · ● OpenAI · ● MCP
```

Do not put a full application header on the landing page.

### Composer suggestions

The small actions beneath the prompt are prompt suggestions, not navigation.

- before typing, show a varied selection from a small curated set of useful Scout requests;
- as the user types, replace them with locally determined suggestions relevant to the current text where useful;
- clicking a suggestion only places its complete example request into the composer so the user can review or edit it;
- never navigate to an unrelated page, open an external link or submit/run the request when a suggestion is clicked;
- keep the implementation small and deterministic enough to test; do not add AI solely for suggestions.

### Result page

Submitting a prompt replaces the landing view.

Provide a clear `← New prompt` action.

Show only sections relevant to the result:

- original request;
- resolved multi-intent plan;
- resolved entities/context;
- generated prompt/result/action;
- relevant remembered knowledge;
- matched rules;
- memory update summary;
- follow-up input that remains attached to the current session.

### Full pages, not drawers

Knowledge, Intents, Tools, Rules, MCP, History and Settings are full-page routes/views.

Do not use slide-out side panels for primary application sections.

### Knowledge drill-down

Knowledge is graph-driven and can be several levels deep.

Examples:

```text
Knowledge
→ Projects
→ Atlas Demo Store
→ Tickets
→ DEMO-1042
→ Pull requests
→ PR #123
```

and:

```text
Knowledge
→ People
→ Person
→ Review observations
→ Source PR/comment
```

Every nested view must have breadcrumbs.

Relationships should be navigable in both directions where relevant.

### CSS

Use semantic CSS custom properties from day one:

```css
:root {
    --bg: ...;
    --surface: ...;
    --surface-2: ...;
    --text: ...;
    --muted: ...;
    --border: ...;
    --accent: ...;
    --success: ...;
    --danger: ...;
}
```

Do not scatter raw theme colours across components.

The default theme is dark, deep navy/black with vibrant cyan, teal, electric blue and violet accents.

Future themes should require only token changes, not markup/component rewrites.

Do not build a theme-management system yet. Merely make the CSS theme-ready.

---

## 8. Query model: one question can contain multiple intents

This is a core requirement.

Do not model a query as exactly one intent.

Example:

```text
Before I start DEMO-1042, show me the ticket details,
create a branch name and use stoker to list atlas-demo.
```

should resolve to something approximately like:

```json
{
  "symbols": [
    {"type":"jira_ticket","key":"DEMO-1042"},
    {"type":"project_or_site","key":"atlas-demo"},
    {"type":"tool","key":"stoker"}
  ],
  "plan": [
    {"intent":"ticket_details"},
    {"intent":"branch_name","dependsOn":["ticket_details"]},
    {"intent":"cli.stoker"}
  ]
}
```

The planner should resolve shared data once.

Do not fetch DEMO-1042 three times because three operations need it.

### Position-independent parsing

Tool names and work symbols may appear anywhere in a sentence.

These should all detect Stoker:

```text
stoker list atlas-demo
use stoker to list atlas-demo
can you check atlas-demo using stoker?
before starting the ticket, run stoker for atlas-demo
```

Never implement tool detection using only `startsWith("stoker ")`.

---

## 9. Deterministic first, AI second

Known work requests should route without AI.

Examples:

```text
Do a full code review of https://github.com/example-org/sample-storefront/pull/42
```

is clearly:

```text
GitHub PR symbol
+
code review operation
```

Likewise:

```text
create a branch name for DEMO-1042
```

should be deterministic.

AI is used only for:

- unresolved/ambiguous intent fragments;
- optional summarisation of excessively large context;
- general questions;
- configuration-assistant draft generation;
- optional improvement of generated wording.

Scout must still provide useful Jira/GitHub/tool workflows with OpenAI disabled.

If part of a mixed query is deterministic and another part is ambiguous, preserve the deterministic portion and send only the unresolved portion for classification.

---

## 10. Symbol extraction

Implement extraction before intent planning.

Initial symbol types:

### Jira

Detect ticket keys:

```regex
\b[A-Z][A-Z0-9]+-\d+\b
```

Also parse configured Jira browse URLs.

### GitHub

Detect:

```text
https://github.com/:owner/:repository/pull/:number
https://github.com/:owner/:repository
```

### Registered tools

Search the whole query for configured tool aliases/phrases.

### Known aliases

Use local aliases to resolve tokens such as:

```text
atlas-demo
atlas demo store
atlas
```

into durable entities.

Keep extractors explicit and testable. Do not send basic regex work to AI.

---

## 11. Intent model

An intent is a small, schema-validated definition.

Do not create a general workflow language.

A useful declarative shape is approximately:

```json
{
  "id": "branch_name",
  "name": "Create branch name",
  "enabled": true,
  "description": "Create a project-aware branch name for a Jira ticket.",
  "examples": [
    "create a branch name for DEMO-1042"
  ],
  "match": {
    "phrases": ["branch name", "create branch", "suggest branch"],
    "symbols": ["jira_ticket"]
  },
  "requires": [
    "jira.issue",
    "project"
  ],
  "output": {
    "type": "branch_name"
  }
}
```

The initial enrichment/output primitives should be a small finite set implemented in code.

Do not let a JSON intent execute arbitrary JavaScript.

Initial intents:

- `code_review`
- `start_ticket`
- `ticket_details`
- `branch_name`
- `tool_action`
- `knowledge_query`
- `general_query`

### CRUD

The UI and MCP must allow:

- list;
- create;
- read;
- update;
- enable;
- disable;
- validate;
- run against mock examples/tests.

Prefer disable over delete when an intent has usage history.

### Simple and advanced editor

Simple mode should expose plain fields.

Advanced mode may expose the raw JSON definition.

Both modes write the same underlying schema.

---

## 12. Intent intelligence helper

The application has a reusable configuration assistant.

For example, the user can say:

```text
When I ask to prepare a PR for review, gather the ticket,
PR details and project rules, then create a checklist.
```

AI may propose an intent definition.

The pipeline must be:

```text
plain English
↓
AI proposal
↓
Zod schema parse
↓
semantic validation
↓
mock test
↓
human review
↓
explicit save
```

Never save or activate raw AI output directly.

The helper should reuse one small service for intents, tools and rules rather than three unrelated AI systems.

---

## 13. Tool model

A tool is a registered capability.

Initially support two generic kinds:

1. CLI
2. HTTP/readable webpage

Complex tools may have a small custom adapter only when necessary.

### CLI safety

Never execute raw user text.

Never use:

```ts
exec(userInput)
```

Use:

```ts
spawn(command, validatedArgs, {
    shell: false,
    cwd
});
```

Arguments must be arrays produced from a validated action definition.

Each action is classified:

```text
read
write
dangerous
```

Read-only actions may be automatic when the request clearly asks for them.

Write/dangerous actions require an explicit visible confirmation or equivalent explicit invocation.

### Stoker

Stoker is a local CLI tool and must be treated as such, not as a remote service.

In the supported local environment the CLI runs inside the `stack` Vagrant machine. Scout invokes a fixed, typed read catalog through host-side `vagrant ssh stack --no-tty -c` from `~/vagrant-stack`; it does not assume a host `stoker` executable. The registered reads cover staging/local deployments, sites, domains, servers, users, jobs, DNS records, site associations, deployment groups, installed command discovery and version. Guest arguments are individually quoted after validation, the host process still uses `shell:false`, and returned Symfony tables fail closed unless their columns and total match the action contract. Never expose `config:show`, arbitrary Stoker commands, generic standard input or mutation prompt scripting.

The system should be able to resolve requests such as:

```text
stoker list atlas-demo
show me atlas-demo staging using stoker
what does stoker know about atlas-demo?
```

The result is remembered as source evidence and related to the project/site entities.

### Git

Git should have a constrained adapter for useful local reads and explicit writes.

Initial read actions can include:

- status;
- current branch;
- log;
- remotes;
- repository root.

Branch creation is a write and should be explicit.

### Webpage tool

The tool system must be capable of representing a safe webpage lookup tool without requiring a new architecture.

A generic HTTP tool should support:

- validated `http`/`https` URL input;
- GET initially;
- timeout;
- maximum response size;
- content-type checks;
- readable text extraction;
- provenance metadata;
- optional local-network blocking by default.

Do not create a general browser automation framework.

### Tool CRUD

UI and MCP support:

- list;
- create;
- edit;
- enable;
- disable;
- validate;
- mock-test;
- inspect usage stats;
- run when policy permits.

A new executable configuration must default to **disabled** until validation and mock contract tests pass.

If a tool needs a custom code adapter that does not exist, the UI should state that clearly instead of pretending the tool is ready.

---

## 14. Rules

Rules are small scoped prompt fragments.

Use Markdown with small frontmatter.

Example:

```md
---
id: atlas-code-review
enabled: true
projects:
  - atlas-demo
intents:
  - code_review
priority: 100
---

When reviewing Atlas Demo Store changes:

- inspect neighbouring implementations before suggesting a new abstraction;
- prefer the existing project pattern where appropriate.
```

Supported initial scopes:

- global;
- intent;
- project;
- repository;
- person;
- tool.

Do not build a general expression language.

Rules require CRUD, validation, enable/disable and a test/match preview in both UI and MCP.

The intelligence helper may propose rules from plain English, but the same validate/review/save pipeline applies.

---

## 15. Memory model

Scout should remember broadly but retrieve narrowly.

Separate:

1. interaction history;
2. raw/normalized source snapshots;
3. durable knowledge/entities/relationships/facts.

Do not treat an AI-generated summary as if it were the source.

### Suggested SQLite tables

Keep the schema small.

#### `entities`

Useful columns:

```text
id
kind
canonical_key
name
title
data_json
created_at
updated_at
first_seen_at
last_seen_at
```

Kinds initially include:

```text
project
repository
ticket
pull_request
person
site
environment
branch
tool
```

#### `aliases`

```text
id
entity_id
alias
normalized_alias
created_at
```

Use this for symbols such as Jira URLs, Jira keys, repo URLs, project aliases and site names.

#### `relationships`

```text
id
from_entity_id
relation
to_entity_id
data_json
source_snapshot_id
created_at
updated_at
```

Examples:

```text
pull_request --implements--> ticket
pull_request --authored_by--> person
pull_request --belongs_to--> repository
repository --belongs_to--> project
ticket --belongs_to--> project
site --belongs_to--> project
```

#### `facts`

```text
id
entity_id
category
text
data_json
origin
confidence
source_snapshot_id
created_at
updated_at
```

Origins:

```text
source
manual
deterministic
ai
agent
```

#### `source_snapshots`

```text
id
provider
kind
external_key
fetched_at
content_hash
payload_json
```

#### `sessions`

Small conversational/request grouping.

#### `interactions`

```text
id
session_id
question
plan_json
context_json
result_json
provider_used
created_at
```

#### `usage_stats`

A small generic usage table is acceptable for intent/tool/rule run counts if it avoids duplicating counters across config files.

Do not introduce dozens of tables pre-emptively.

---

## 16. Provenance

Every remembered fact should identify where it came from when practical.

A reviewer comment is source evidence.

An inferred reviewer preference is a derived observation.

These must not be conflated.

If Codex writes a fact through MCP, record:

```text
origin: agent
client: codex
session/task identifier where available
supporting entity/source reference where available
```

Do not let Codex silently promote one isolated review comment into a global coding rule.

---

## 17. Jira integration

Implement a narrow client.

Initial reads:

- issue;
- comments;
- linked issues;
- linked pull requests discovered from Jira Development information, with remote-link fallback;
- project metadata required for mapping.

Normalize useful fields:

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
parent/epic
comments
linked issues
configured custom fields
updated timestamp
```

Paginate Jira comments to completion. A ticket request must resolve every unique linked pull request reported by Jira and gather its current GitHub evidence before compiling the result.

Jira custom-field mappings belong in local content/project configuration, not hardcoded globally.

For `start_ticket`, refresh Jira.

For `ticket_details`, local memory can be shown immediately with freshness metadata and refresh when needed.

---

## 18. GitHub integration

Implement a narrow client.

For PR review context gather:

- PR title/body/state;
- author;
- base/head;
- changed files;
- diff/patch where practical;
- commits;
- reviews;
- review comments;
- issue comments;
- repository metadata.

Descriptions and the full bodies of reviews, inline review comments and issue/PR conversation comments are evidence, not merely person-discovery signals. Retain them with source provenance and show a bounded readable digest in compiled output.

Extract Jira keys from:

- PR title;
- PR body;
- branch name;
- commit messages;
- relevant comments.

Normalize GitHub users into person identities.

Never automatically merge people because display names look similar.

---

## 19. Project resolution

Projects are long-lived scopes connecting work systems.

Example project configuration:

```json
{
  "id": "atlas-demo",
  "name": "Atlas Demo Store",
  "aliases": ["atlas-demo", "atlas demo store", "atlas"],
  "jiraProjects": ["DEMO"],
  "githubRepositories": ["example-org/example"],
  "localPaths": ["/path/to/repository"],
  "branchAlias": "atlas",
  "sites": ["atlas-demo"]
}
```

Resolution order:

1. explicit existing relationship;
2. configured mapping;
3. known alias;
4. strong source relationship;
5. unresolved candidate.

Do not invent project relationships from weak guesses.

---

## 20. Branch naming

Branch naming should be deterministic.

Default structure:

```text
{ticket}-{projectAlias}-{slug}
```

Example:

```text
DEMO-1042-atlas-cache-catalog-lookups
```

Algorithm:

1. resolve ticket;
2. fetch summary if needed;
3. resolve project;
4. get project alias;
5. slugify summary;
6. remove noise/stop words only where safe;
7. enforce a reasonable max length;
8. return result.

AI may optionally improve a poor slug but is not required.

---

## 21. Context compiler

The context compiler is central but should remain simple.

It should accept:

- query/session;
- planned intents;
- resolved entities;
- fresh source evidence;
- relevant facts;
- matching rules;
- selected recent linked interactions;
- tool results.

It outputs a structured context envelope and, where needed, a prompt.

Do not stuff all historical memory into every request.

Retrieve only facts linked to the current entities/intents/project/repository/person/tool.

Prefer deterministic trimming before AI summarisation.

Generated prompts should use clear sections such as:

```text
Task
Resolved entities
Fresh source context
Relevant remembered knowledge
Rules/constraints
Expected output
MCP instructions
```

Omit empty sections.

---

## 22. Core query service

Both the UI and MCP must call the same application services.

Conceptually:

```ts
async function runQuery(input: QueryInput): Promise<QueryResult> {
    const symbols = extractSymbols(input.text);
    const plan = await planIntents({ text: input.text, symbols });
    const requirements = mergeRequirements(plan);
    const context = await resolveContext({ input, symbols, plan, requirements });
    await rememberEvidence(context.evidence);
    const compiled = await compileContext(context);
    const result = await executePlan(compiled);
    await recordInteraction({ input, plan, compiled, result });
    return result;
}
```

This is the conceptual flow, not a requirement to create exactly these classes/files.

Keep it easy to debug.

The result should contain enough trace information to explain:

- symbols found;
- intents matched;
- why they matched;
- sources refreshed;
- rules applied;
- memory updated;
- provider/tool used.

---

## 23. MCP is a first-class read/write interface

MCP is not merely a context reader.

It allows Codex CLI, Codex in VS Code and other clients to retrieve context **and write durable knowledge back**.

This is crucial because the user may bypass Scout's web prompt entirely.

MCP is also not a mirror of the local database. Durable Knowledge is MCP-private by default. The user explicitly exposes an entity and, separately, any aliases, facts or relationships that may leave Scout. Reads require an exact requested entity; broad search, context construction and graph traversal must not inject unrelated records. A relationship is visible only when it and both endpoint entities are exposed. Raw source snapshots, structured source payloads and interaction history are never returned through the Knowledge projection. MCP clients cannot change exposure flags, and MCP-created Knowledge remains private until reviewed in Scout.

### Expected Codex lifecycle

```text
user opens Codex directly
↓
Codex receives task
↓
context.build
↓
Codex works
↓
missing context?
    memory.search / context.resolve
↓
new durable discovery?
    memory.add_fact / memory.link / memory.upsert
↓
configuration needs change?
    intents/tools/rules CRUD + validate/test
↓
finish
    interactions.record
```

### Required MCP capabilities

Names may be adjusted to SDK conventions, but functionality must exist.

#### Context

```text
context.build
context.resolve
context.trace
```

#### Memory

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

#### Entity reads

```text
entities.get
entities.links
projects.get
tickets.get
pull_requests.get
people.get
```

#### Intent configuration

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

#### Rules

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

#### Tools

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

#### Interaction write-back

```text
interactions.record
interactions.get
```

### Important MCP constraint

MCP handlers should be thin wrappers over the same services used by the web UI.

Do not implement a second application inside `mcp/server.ts`.

---

## 24. MCP setup UX

Scout needs a dedicated MCP page.

Show:

- server status;
- stdio command;
- capability summary;
- connection test;
- setup instructions for Codex/VS Code;
- write-back model.

Preferred server invocation:

```text
scout mcp --stdio
```

Also support useful local diagnostics such as:

```text
scout mcp config
scout mcp doctor
```

Ship `docs/MCP.md`.

The docs and UI must derive or share setup values so they do not drift.

Do not automatically edit third-party configuration files in the first implementation. Show/copy the required configuration.

---

## 25. Minimal repository agent instruction

Scout exists partly to avoid giant `AGENTS.md` files.

Documentation should recommend a very small project instruction such as:

```md
Use Scout MCP for task/project context.

At the start of substantial work, call `context.build` with the user's task and current working directory.

If relevant context appears missing, search/resolve it through Scout rather than silently assuming it does not exist.

Write back durable project knowledge and useful relationships when they are discovered.
```

Do not make repositories copy Scout's knowledge into `AGENTS.md`.

---

## 26. Mock-first development

This is a non-negotiable development requirement.

Normal development/tests must not depend on live Jira, GitHub or CLI state.

Use small interfaces with fixture-backed implementations.

Conceptually:

```text
JiraClient
├── live
└── fixture

GitHubClient
├── live
└── fixture

ToolRunner
├── live
└── fixture
```

Do not introduce a DI framework. Pass dependencies through a small `createAppServices()` function or plain constructor/function parameters.

### Scripts

Aim for behaviour approximately like:

```text
npm run dev        # fixture/mock data
npm run dev:live   # explicit live integrations
npm run start      # compiled app with live integrations
npm run start:fixture # compiled app with fixture integrations
npm test           # fixture-only
npm run test:ui    # fixture-only Playwright
```

The compiled/installed Scout app is allowed to use live integrations normally. The safety boundary is specifically development/test mode.

### Fixture capture

Provide an explicit helper for representative read-only live capture, e.g.:

```text
scout fixture capture jira DEMO-1042
scout fixture capture github example-org/repository#42
scout fixture capture tool stoker atlas-demo
```

A fixture capture must:

- require explicit live mode;
- be read-only;
- sanitize credentials/auth headers;
- remove irrelevant sensitive transport metadata;
- save stable fixtures under `tests/fixtures/`;
- never execute a write merely to obtain test data.

---

## 27. Tests are part of the feature

Do not treat tests as cleanup after implementation.

### Intent tests

Every intent should cover:

- positive matches;
- negative matches;
- symbols in different sentence positions;
- multiple intents coexisting;
- requirements merged/deduplicated;
- fixture-backed enrichment;
- expected plan;
- expected output/prompt/action.

For deterministic prompts with stable fixtures, exact or snapshot/golden tests are appropriate.

Avoid snapshots containing huge volatile payloads.

### Tool tests

Every tool/action must test:

- valid input;
- invalid input;
- exact executable and argument array for CLI actions;
- `shell: false` invariant;
- mode classification;
- fixture output;
- normalized output;
- timeout/error behaviour;
- confirmation requirement for write/dangerous actions.

Test the action that **would run**, not merely tool matching.

### Rule tests

Cover:

- scope match;
- non-match;
- priority/order;
- disable behaviour;
- final prompt injection.

### MCP tests

Cover:

- `context.build`;
- memory CRUD;
- links;
- intent CRUD + validate/test;
- rule CRUD + validate/test;
- tool CRUD + validate/test;
- a Codex-style recovery flow;
- write-back provenance.

### UI tests

Use Playwright only for high-value flows:

```text
landing → query → multi-intent result
Knowledge → collection → entity → linked entity → breadcrumb back
add/edit intent → validate → mock test → save
add/edit tool → validate → mock test → enable/disabled state
add/edit rule → test matching → save
MCP page → setup/status
```

Do not test pixel-perfect CSS.

---

## 28. Configuration-assistant testing

AI-generated configuration is untrusted input.

For intent/tool/rule proposals test:

```text
model output
↓
schema parse
↓
semantic validation
↓
safety validation
↓
mock test
↓
review
↓
save
```

Malformed or unsafe proposals must be rejected clearly.

If OpenAI is absent, manual CRUD must still work.

---

## 29. AI provider contract

Keep AI behind one tiny contract.

Something like:

```ts
interface AssistantProvider {
    classify?(input: ClassificationInput): Promise<Classification>;
    complete(input: CompletionInput): Promise<Completion>;
}
```

Initial implementations:

```text
none
OpenAI
command provider (optional Codex/local command)
```

Do not make all code import OpenAI SDK types.

Known intents should not require the provider.

General questions can route to the provider.

If a user asks for current information such as weather, do not pretend plain model knowledge is current. Only answer through a provider/tool with current-information capability or state the limitation.

---

## 30. Knowledge UX

Knowledge home should provide global search and major entity categories:

- Projects;
- Tickets;
- People;
- Pull Requests;
- Repositories;
- Sites & environments.

Clicking a category opens a list/table.

Clicking `View` opens the entity detail page.

Entity detail pages show:

- identity;
- aliases;
- relevant source fields;
- freshness;
- facts;
- relationships;
- source snapshots;
- linked interactions;
- manual notes.

Every mutable Knowledge layer must be manageable in the UI. Users can create, edit and remove entities, aliases, manual facts and relationships for projects, tickets, people, repositories, sites and tools. Raw source snapshots remain immutable evidence; editing a source-derived fact creates a manual replacement with explicit provenance rather than rewriting the captured provider response.

Scout must also recognise constrained natural-language knowledge statements such as:

```text
Atlas Demo Store's main repo is https://github.com/example-org/atlas-demo-store
```

These statements create a visible proposal, not an immediate write. The user must confirm or reject the exact proposed change. Accepted and rejected proposals, plus all direct edits, are recorded in a local audit trail.

Later AI knowledge management and triage must use this same proposal/validation/audit boundary. AI may suggest merges, corrections, stale facts or new relationships, but must not silently mutate durable Knowledge.

A person view should act like a people directory entry and show where the person appeared or contributed:

- Jira tickets;
- PR authorship;
- review comments;
- projects;
- evidence-backed reviewer observations.

Jira, GitHub and local profiles remain separate source identities. Users may explicitly confirm a `same_person_as` link between person records; that link must be visible and navigable from either profile without discarding either canonical key or its provenance. Similar display names may be suggested for review but must never be linked automatically. The identity link follows the same per-item MCP exposure gate as every other relationship.

Do not automatically elevate every observation into a rule.

---

## 31. Intents/Tools/Rules management UX

All three use a shared visual pattern:

```text
list
→ create/edit
→ simple editor
→ advanced editor
→ validate
→ mock test
→ save
→ enable/disable
```

Show lightweight stats:

- enabled/disabled;
- run/match count;
- last used;
- source (manual/AI-assisted/built-in).

The intelligence helper should be visually available at create/edit time but must not obscure the structured configuration that will be saved.

---

## 32. Settings UX

Settings is **not** the place for Jira/GitHub/OpenAI credentials.

Use Settings for app-owned content/preferences only, initially:

- content/defaults;
- memory/source freshness;
- data export/import/backup;
- development/mock diagnostics;
- link to MCP setup;
- appearance placeholder for future themes.

Do not implement an elaborate settings framework.

---

## 33. Error handling

Errors should be useful and local.

Examples:

```text
Jira is not configured.
GitHub request failed: 403.
Stoker executable was not found.
Tool input failed validation: site contains unsupported characters.
Intent definition is invalid: output.type is required.
```

Do not expose stack traces in normal UI output.

Do log development diagnostics locally without credentials.

External integration failure should not corrupt remembered data.

If stale local data exists, the UI may show it with a clear stale/freshness indicator.

---

## 34. CLI surface

Keep CLI commands small.

A reasonable initial surface:

```text
scout                     # start local web UI
scout mcp --stdio
scout mcp config
scout mcp doctor
scout fixture capture ...
scout doctor
```

Do not turn Scout into a second full CLI product unless needed.

The natural-language web entrypoint and MCP are the core interfaces.

---

## 35. Security invariants

These are hard requirements:

- HTTP UI binds only to localhost;
- no telemetry;
- no remote database;
- `.env` secrets never render in UI/MCP/prompts/logs;
- CLI uses `spawn(..., { shell:false })`;
- user text never becomes a shell command string;
- tool inputs are schema validated;
- write/dangerous actions require explicit approval;
- AI configuration is validated before save;
- AI cannot dynamically write and activate arbitrary runtime code;
- new executable tools start disabled until validated/tested;
- source evidence and derived knowledge remain distinguishable.

---

## 36. Initial vertical slices

Do not attempt every feature simultaneously.

Build the phases under `codex/` sequentially.

The first genuinely useful vertical slice is:

```text
landing input
↓
symbol extraction + multi-intent planner
↓
fixture Jira/GitHub
↓
SQLite memory
↓
code_review / start_ticket / ticket_details / branch_name
↓
result page
↓
copy generated prompt
```

Only after this works with tests should you add broader management, local tools, MCP write-back and optional AI.

---

## 37. Seed/demo cases

Use these as canonical fixtures and acceptance examples:

### PR review

```text
Do a full code review of https://github.com/example-org/sample-storefront/pull/42
```

Expected high-level behaviour:

- detect `code_review`;
- resolve PR/repository;
- load fixture PR metadata/diff/reviews;
- discover linked Jira key where fixture provides it;
- resolve people/project;
- store/update entities + relationships;
- apply relevant rules;
- produce Codex-ready review prompt.

### Start ticket

```text
I am about to start working on https://jira.example.test/browse/DEMO-1042
```

Expected:

- detect `start_ticket`;
- resolve Jira ticket;
- resolve Atlas Demo Store/project fixture mapping;
- generate branch suggestion;
- compile implementation prompt.

### Branch name

```text
create a branch name for DEMO-1042
```

Expected:

```text
DEMO-1042-atlas-cache-catalog-lookups
```

for the canonical fixture.

### Local details

```text
show details about DEMO-1042
```

Expected:

- retrieve remembered entity first;
- show freshness;
- no AI requirement.

### Stoker

```text
Can you check what staging sites exist for atlas-demo using stoker?
```

Expected:

- detect Stoker regardless of word position;
- resolve Atlas Demo Store/site symbol;
- fixture tool run in development;
- remember tool evidence.

### Multi-intent

```text
Before I start DEMO-1042, show me the ticket details,
create a branch name and use stoker to list atlas-demo.
```

Expected:

- multiple ordered intents;
- one Jira enrichment shared by operations;
- tool operation represented separately;
- one combined result/trace.

### General query

```text
what is the weather like in Shanklin
```

Expected:

- no work context injected;
- route to configured general provider/current-information tool when available;
- otherwise return a clear provider capability message.

---

## 38. Code quality expectations

Prefer:

- explicit names;
- short functions;
- early returns;
- Zod at trust boundaries;
- typed result objects;
- small SQL statements;
- database transactions only where consistency requires them;
- comments explaining non-obvious policy, not obvious syntax;
- direct tests near behaviour.

Avoid:

- classes with one method;
- `Base*`, `Abstract*`, `ManagerFactory`, `ProviderFactoryFactory` style abstractions;
- generic CRUD frameworks;
- deep inheritance;
- magic decorators;
- global mutable state;
- single files with every feature;
- equally, hundreds of 20-line files.

Aim for a codebase a developer can understand quickly.

---

## 39. Development behaviour for Codex

When implementing Scout itself:

1. inspect the existing repository before creating files;
2. read the current phase prompt;
3. implement only that phase's scope plus prerequisites;
4. use fixture integrations by default;
5. run tests frequently;
6. do not call live Jira/GitHub/CLI writes;
7. if a small live read is necessary to understand source shape, use explicit live mode and capture a sanitized fixture immediately;
8. update docs when interfaces/configuration change;
9. preserve the Scout dark visual language;
10. do not replace simple existing code with a framework merely because you prefer another stack;
11. do not perform broad refactors unrelated to the current phase;
12. before adding a dependency, explain in code review terms what concrete problem it solves and prefer the platform where possible.

If Scout MCP is already available while developing Scout, use it for durable design/project discoveries, but do not make bootstrapping the repository depend on a running Scout instance.

---

## 40. Phase completion rule

At the end of every phase:

- run unit/contract tests;
- run relevant Playwright flow(s);
- report what changed;
- report tests run;
- report any explicit deviations from this specification;
- leave the repository runnable;
- do not continue to the next phase with known failing tests.

If implementing all phases in one Codex session, still treat these as hard checkpoints.

---

## 41. Final acceptance criteria

Scout is complete for the initial version when:

1. `scout` starts a local UI on `127.0.0.1`.
2. The landing UI matches the supplied interaction model and dark/vibrant branding.
3. Integration health is read-only and sourced from `.env` configuration/health checks.
4. GitHub PR URLs are detected without AI.
5. Jira keys/URLs are detected without AI.
6. Tool aliases are position-independent.
7. A query can produce multiple ordered intents.
8. Shared context is gathered once per query/session.
9. PR review fixtures produce a usable Codex review prompt.
10. Start-ticket fixtures produce a usable work prompt.
11. Branch naming is deterministic/project aware.
12. Ticket details can be served from local memory with freshness metadata.
13. Entities, aliases, relationships, facts, source snapshots and interactions persist in SQLite.
14. Repeated requests update existing entities rather than duplicating them.
15. Knowledge supports collection → detail → related entity drill-down with breadcrumbs.
16. People pages expose linked Jira/GitHub/review evidence.
17. Intents have CRUD, enable/disable, validation, tests and AI-assisted draft creation.
18. Tools have CRUD, safety mode, validation, tests, usage data and AI-assisted draft creation.
19. Rules have CRUD, scopes, matching preview/tests and AI-assisted draft creation.
20. Stoker works as a local registered tool with fixture-backed development tests.
21. Git local reads are supported safely.
22. MCP exposes context, memory write-back and validated intent/rule/tool CRUD.
23. Codex can recover context through MCP even when the user bypasses Scout UI.
24. Codex can write durable discoveries back with provenance.
25. MCP setup/status/docs exist.
26. OpenAI can be completely absent and core work flows still work.
27. Development tests run entirely against mocks/fixtures by default.
28. New tool actions test the exact executable/argument array and `shell:false` policy.
29. Critical UI flows have Playwright coverage.
30. The app contains no framework/infrastructure added solely for hypothetical future needs.
31. CSS is theme-token based and dark theme is polished.
32. The repository remains small enough for Codex and a human developer to navigate quickly.
33. Natural-language knowledge statements require confirmation before becoming durable facts or relationships.
34. Entities, aliases, manual facts and relationships are editable through Knowledge UI with an audit trail.
35. AI knowledge triage uses reviewed proposals and cannot silently rewrite source evidence.

---

## 42. Final instruction

The success of Scout is **not** measured by how much architecture you create.

It is measured by whether this happens reliably:

```text
small natural-language request
→ Scout understands the work
→ Scout gathers the right context
→ Scout remembers useful durable knowledge
→ Scout produces one useful result/action
→ Codex and Scout keep each other informed through MCP
```

Build the smallest clear system that satisfies that behaviour.

When in doubt, choose the implementation with fewer moving parts.
