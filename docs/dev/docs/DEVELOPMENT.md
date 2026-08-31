# Scout development contract

## Default to mocks

Development is fixture-first.

Expected scripts:

```bash
npm run dev
npm test
npm run test:ui
```

must not require live Jira, GitHub or Stoker data.

Use an explicit command such as:

```bash
npm run dev:live
```

for real integrations.

The compiled application entrypoint is live by default:

```bash
npm run build
npm run start
```

Use `npm run start:fixture` only when a compiled fixture-mode run is specifically required.

## Adding or changing an intent

1. define/update the schema-backed intent;
2. add positive matcher cases;
3. add negative matcher cases;
4. add multi-intent cases if relevant;
5. add fixture enrichment if required;
6. assert the resulting plan;
7. assert the resulting prompt/result/action;
8. add/update the management UI test if the CRUD flow changed;
9. only then enable the intent.

## Adding or changing a tool

1. define its inputs and safety mode;
2. validate inputs;
3. use an existing generic adapter when possible;
4. add a custom adapter only when the generic CLI/HTTP implementation is insufficient;
5. create a fixture response;
6. test the exact action that would execute;
7. for CLI, assert executable + argument array + `shell:false`;
8. test failure/timeout behaviour;
9. keep it disabled until validation/tests pass.

## Live fixture capture

A small read-only live call may be used to understand real source shape.

Immediately sanitize/capture it as a fixture and continue implementation against the fixture.

Never use live write operations to generate fixtures.

Scout provides explicit normalized, read-only capture commands. The output path is required and is written with owner-only permissions:

```bash
npm run capture:jira -- DEMO-1042 .tmp/captures/DEMO-1042.json
npm run capture:github -- https://github.com/example-org/sample-storefront/pull/42 .tmp/captures/pr-42.json
```

Both commands require the matching `.env` credentials and use the same narrow live clients as `npm run dev:live`. Review captured content before promoting it into committed fixture data.

## Dependencies

Before adding a package, prefer Node/browser platform features.

Dependencies should solve an obvious concrete problem.

Do not add an application framework or abstraction package for aesthetics.

## Refactoring

Do not refactor unrelated code while implementing a feature.

Only extract a reusable abstraction once multiple concrete uses justify it.

## Phase gate

Do not move to the next `codex/` phase with failing tests.
