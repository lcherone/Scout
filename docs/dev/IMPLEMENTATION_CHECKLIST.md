# Scout implementation checklist

## Foundation
- [x] Node + TypeScript app
- [x] Express + Nunjucks
- [x] SQLite + migrations
- [x] `127.0.0.1` binding
- [x] `.env` integration config
- [x] dark Scout theme/assets
- [x] fixture-first test harness

## Query/core
- [x] Jira symbol extraction
- [x] GitHub PR/repo symbol extraction
- [x] position-independent tool extraction
- [x] alias lookup
- [x] multi-intent planner
- [x] merged context requirements
- [x] trace/debug result

## Memory
- [x] entities
- [x] aliases
- [x] relationships
- [x] facts + provenance
- [x] source snapshots
- [x] sessions/interactions
- [x] FTS search
- [x] reviewed knowledge proposals + audit trail

## Work flows
- [x] code review
- [x] start ticket
- [x] ticket details
- [x] branch name
- [x] knowledge query
- [x] general fallback

## Integrations
- [x] Jira fixture + live client
- [x] GitHub fixture + live client
- [x] health status
- [x] explicit live fixture capture

## Knowledge UI
- [x] home/search
- [x] project collection/detail
- [x] ticket collection/detail
- [x] people collection/detail
- [x] PR collection/detail
- [x] repository collection/detail
- [x] site/environment collection/detail
- [x] breadcrumbs
- [x] bidirectional links
- [x] entity create/edit/delete for every knowledge collection
- [x] alias/fact/relationship editing
- [x] natural-language knowledge confirmation flow
- [x] immutable source evidence alongside manual overrides

## Configuration
- [x] intents CRUD
- [x] tools CRUD
- [x] rules CRUD
- [x] simple/advanced editors
- [x] usage stats
- [x] validate/test before enable
- [x] AI-assisted configuration draft

## Tools
- [x] safe CLI runner
- [x] Stoker adapter
- [x] Git adapter
- [x] GitHub PR evidence adapter
- [x] generic HTTP/webpage reader
- [x] read/write/dangerous policy

## MCP
- [x] deny-by-default per-entity/alias/fact/relationship exposure
- [x] exact-record reads without broad knowledge enumeration
- [x] relationship exposure requires both endpoints
- [x] MCP writes cannot expose their own output
- [x] context build/resolve/trace
- [x] memory CRUD
- [x] entity reads/links
- [x] intent CRUD/test
- [x] rule CRUD/test
- [x] tool CRUD/test/run
- [x] interaction write-back
- [x] setup UI/docs/doctor
- [x] Codex recovery/write-back tests

## AI
- [x] none provider
- [x] optional OpenAI provider
- [x] ambiguous classification
- [x] general query fallback
- [x] config assistant
- [x] reviewed knowledge triage (stale/conflicting facts, relationships and duplicate entities)

## Tests
- [x] intent contract tests
- [x] prompt/action golden tests
- [x] tool executable/args tests
- [x] rules tests
- [x] MCP tests
- [x] Playwright critical flows
- [x] normal tests cannot hit live services

## Final
- [x] packaging/CLI
- [x] README
- [x] `.env.example`
- [x] data export/backup
- [x] polished dark UI
- [x] no speculative framework/infrastructure

## Final acceptance evidence

- `npm test`: 18 files, 66 tests passed.
- `npm run test:ui`: 18 critical browser flows passed in fixture mode.
- `npm run build`: TypeScript compilation passed after a clean output build.
- Security audit: no command execution through `exec`, no `shell: true`, validated tool inputs, private credentials, and thin MCP wrappers over shared services.
- Packaging audit: the installable archive contains only runtime code, templates, assets, setup docs and the environment template.
