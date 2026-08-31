# Phase 5 — Local tools

Read the master prompt first.

## Objective

Implement Scout's safe tool registry and initial local/HTTP tools without creating arbitrary shell execution.

## Tool schema/service

Support:

- ID/name;
- enabled;
- aliases/triggers;
- kind: CLI or HTTP;
- safety mode: read/write/dangerous;
- actions;
- typed inputs;
- validation;
- timeout/limits;
- adapter identifier when custom logic is needed;
- usage stats.

Support CRUD + validate + mock-test + enable/disable.

New executable tools default disabled until valid/tested.

## CLI runner

Use `spawn` with an executable and argument array.

Always `shell:false`.

Never construct a shell command string from natural-language input.

Return structured result:

```text
exit code
stdout
stderr
duration
command identifier / safe args trace
```

Do not persist credentials or environment secrets.

## Stoker

Implement a focused Stoker adapter/configuration based on fixture data first.

Support the read operation(s) required by the current Scout concept, initially list/inspect-style staging data.

Queries mentioning Stoker anywhere in the sentence must resolve correctly.

Store Stoker output as source evidence and link parsed site/project information to existing entities.

When the planner emits a Stoker tool action, the shared query service must run the validated read adapter before compiling the response. Showing a detected tool intent without running its required adapter is not considered successful execution.

Do not add a Stoker setup flow. Stoker is a local installed tool.

The live adapter uses the canonical host-side Vagrant boundary rather than assuming a host `stoker` binary:

```text
cwd: ~/vagrant-stack
vagrant ssh stack --no-tty -c "exec env HOME=/home/vagrant /usr/local/bin/stoker ..."
```

Only fixed read actions from StokerAPI's audited command catalog are registered: staging/local deployments, sites, domains, servers, users, jobs, DNS records, site associations, deployment groups, installed commands and version. Each action uses canonical command names, the non-interactive/read flags, validated target values and a fixed guest executable. Symfony table output must match the action's exact columns and reported total before it is accepted as fresh evidence. Do not expose `config:show`, a generic Stoker command, caller-supplied stdin or mutation commands through this adapter.

## Git

Implement a small Git adapter.

Read operations initially:

- status;
- current branch;
- repository root;
- remotes;
- concise log.

Any write such as branch creation must be explicit and classified write.

## GitHub PR evidence

The built-in `github_pr` adapter uses the authenticated `gh` CLI through fixed `shell:false` read contracts. It accepts a full GitHub PR URL, `owner/repository#number`, or a PR number resolved against the current repository.

Read actions:

- `inspect` returns the exact head SHA, branches, files, commits, reviews and check rollup;
- `diff` returns the complete PR patch;
- `checks` returns current CI state, workflow and links;
- `threads` resolves the exact PR identity before using a parameterized GraphQL query for unresolved review threads;
- `package_chain` identifies changed dependency manifests/lockfiles, pin evidence and only linked PR URLs that GitHub successfully resolves.

The adapter never comments, approves, merges, closes or mutates a pull request. PR-like text is not reported as a linked PR unless a read-only `gh pr view` confirms it.

## Generic webpage reader

Implement a small generic HTTP read adapter so a tool can accept a URL and return normalized readable content.

Requirements:

- only http/https;
- timeout;
- maximum response bytes;
- content type validation;
- readable text output;
- source URL/provenance;
- prevent unexpected local file protocols;
- block local/link-local network targets by default unless tool config explicitly permits them.

Do not add browser automation.

## Tool intelligence helper

Extend the shared configuration helper to propose tool definitions.

Example:

```text
Add a tool that can look up a webpage when given a URL.
```

Should propose the generic HTTP adapter shape rather than generate arbitrary code.

If an unsupported custom adapter is required, mark it as requiring implementation and keep the tool disabled.

## UI

Tools page:

- list;
- status;
- kind/mode;
- usage count;
- edit;
- enable/disable;
- add tool.

Editor:

- intelligence helper;
- simple mode;
- advanced mode;
- validation;
- fixture/mock test;
- exact action preview for CLI tools;
- safety state.

## Tests

For each tool/action test the exact executable and args or HTTP request shape.

Explicitly test malicious/unexpected input rejection.

Playwright should cover adding/editing a tool, validating it, running its mock, and showing disabled/ready state appropriately.

## Acceptance gate

Scout can safely use Stoker/Git and represent an HTTP webpage reader without exposing a raw shell or generic execution platform. A detected Stoker read action executes through the registered adapter and its structured evidence appears in the compiled multi-intent output.

## Implemented extensibility contract

The `/tools` registry is the single execution boundary used by the web query service and MCP. Built-in adapters provide Stoker, read-only Git inspection and bounded public webpage reading. Additional CLI tools can be registered without application code when an executable-and-argument-array contract is sufficient; custom behaviour uses a named adapter and remains disabled until that adapter exists.

Every new or changed saved definition is disabled and its prior test state is invalidated. It can only be enabled after the saved definition passes its mock contract. Prompt recognition derives from enabled tool IDs, names, aliases and triggers, so adding a tool does not require changing the symbol parser. CLI execution always uses `spawn` with `shell:false`, a restricted environment, explicit time/output limits and separate arguments. HTTP reads reject credentials, non-HTTP protocols, redirects, unsupported content types, oversized responses, and private/loopback/link-local targets by default.
