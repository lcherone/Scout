import { describe, expect, it } from "vitest";
import { fixtureJiraIssue, fixturePullRequest } from "../../src/fixtures.js";
import { branchNameFor, compileCodeReviewPrompt, compileStartTicketPrompt, formatToolResult } from "../../src/prompts.js";

describe("prompt compilation", () => {
  it("builds the canonical branch name exactly", () => {
    expect(branchNameFor(fixtureJiraIssue)).toBe("DEMO-1042-atlas-cache-catalog-lookups");
  });

  it("removes repeated project words and limits the summary to five meaningful words", () => {
    expect(branchNameFor({ ...fixtureJiraIssue, summary: "DEMO-1042 / atlas / Add a cache for the large product listing page" })).toBe("DEMO-1042-atlas-add-cache-large-product");
  });

  it("uses a stable fallback when a summary contains no meaningful words", () => {
    expect(branchNameFor({ ...fixtureJiraIssue, summary: "The and for" })).toBe("DEMO-1042-atlas");
  });

  it("keeps the code-review prompt stable and context-rich", () => {
    expect(compileCodeReviewPrompt(fixturePullRequest, fixtureJiraIssue)).toMatchInlineSnapshot(`
      "Task
      Perform a full code review of example-org/sample-storefront#42: DEMO-1042 Cache catalog lookups.

      Pull request
      State: open
      Branches: DEMO-1042-atlas-cache-catalog-lookups → main
      Author: Developer One
      Reviewers: Reviewer One, Reviewer Two
      Description: Adds a bounded cache to the synthetic catalog lookup path for DEMO-1042.

      Linked ticket
      DEMO-1042 — Cache catalog lookups
      Reduce repeated catalog lookups while preserving the rendered demo results.

      Jira discussion (1)
      - Reporter One · 2026-08-29T15:10:00.000Z
        Please include a fixture-backed regression test for the demo behavior.

      Changed files
      - src/catalog/cache.ts (modified): Cache the stable field mapping after the first successful build.

      Submitted reviews
      - Reviewer One · COMMENTED: The synthetic fixture needs an explicit regression assertion before merging.

      Inline review comments
      - Reviewer One, src/catalog/cache.ts:42: Please add a test showing the cached and uncached demo results match.

      Expected output
      Lead with actionable findings ordered by severity, with file/line references and requirement impact. If there are no findings, say so explicitly. End with a compact handover covering review outcome, verification gaps, blockers and the next action; omit empty sections and do not repeat the source context. Do not change code unless explicitly asked."
    `);
  });

  it("keeps the start-ticket prompt stable", () => {
    const prompt = compileStartTicketPrompt(fixtureJiraIssue);
    expect(prompt).toContain("Prepare implementation work for DEMO-1042 — Cache catalog lookups.");
    expect(prompt).toContain("DEMO-1042-atlas-cache-catalog-lookups");
    expect(prompt).toContain("acceptance evidence from the ticket and reviews");
    expect(prompt).toContain("next owner/action");
    expect(prompt).not.toContain("Linked pull requests (0)");
  });

  it("omits empty evidence sections from generated prompts", () => {
    const pullRequest = { ...fixturePullRequest, reviews: [], reviewComments: [], issueComments: [] };
    const prompt = compileCodeReviewPrompt(pullRequest, { ...fixtureJiraIssue, comments: [] });
    expect(prompt).not.toContain("Jira discussion");
    expect(prompt).not.toContain("Submitted reviews");
    expect(prompt).not.toContain("Inline review comments");
    expect(prompt).not.toContain("PR conversation");
    expect(prompt).toContain("compact handover");
  });

  it("bounds large PR context while retaining an omission trace", () => {
    const pullRequest = {
      ...fixturePullRequest,
      files: Array.from({ length: 67 }, (_, index) => ({ path: `src/file-${index}.ts`, status: "modified", patch: "x".repeat(2_000) })),
    };
    const prompt = compileCodeReviewPrompt(pullRequest, fixtureJiraIssue);
    expect(prompt.length).toBeLessThan(30_000);
    expect(prompt).toContain("42 additional changed files retained in source memory");
    expect(prompt).not.toContain("src/file-66.ts");
  });

  it("formats Stoker deployment records as a compact readable list", () => {
    const output = formatToolResult({
      tool: "stoker", action: "list", target: "atlas-demo", stdout: "retained raw output", exitCode: 0, durationMs: 4_556,
      records: [
        { Handle: "atlas-demo", Alias: "staging", Status: "deployed", Branch: "main", Machine: "demo-host" },
        { Handle: "atlas-demo", Alias: "review", Status: "updating", Branch: "DEMO-1042", Machine: "demo-host" },
      ],
    });
    expect(output).toBe("Stoker · staging deployments\nTarget: atlas-demo · 2 found · 4.6s\n\n- staging — deployed · main · demo-host\n- review — updating · DEMO-1042 · demo-host");
    expect(output).not.toContain("Exit code");
    expect(output).not.toContain("retained raw output");
    expect(formatToolResult({ tool: "stoker", action: "list", target: "atlas-demo", stdout: "0 list records\nNo matching records.", records: [], durationMs: 3_500 }))
      .toBe("Stoker · staging deployments\nTarget: atlas-demo · 0 found · 3.5s\n\nNo matching records.");
  });
});
