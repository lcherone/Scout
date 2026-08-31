import { describe, expect, it, vi } from "vitest";
import { openDatabase } from "../../src/database.js";
import { fixtureJiraIssue, fixtureJiraIssueSecondary, fixturePullRequest, fixtureTicketPullRequests } from "../../src/fixtures.js";
import type { GitHubClient, JiraClient, ToolRunner } from "../../src/integrations.js";
import { MemoryStore } from "../../src/memory.js";
import { QueryService } from "../../src/query.js";

const tools: ToolRunner = { mode: "fixture", async health() { return { available: true }; }, async run() { return null; } };
const githubEmpty: GitHubClient = { mode: "fixture", async health() { return { available: true }; }, async getPullRequest() { return null; } };

describe("query enrichment orchestration", () => {
  it("fetches a shared Jira requirement once before compiling multiple intents", async () => {
    const database = openDatabase(":memory:");
    const getIssue = vi.fn(async () => fixtureJiraIssue);
    const jira: JiraClient = { mode: "live", async health() { return { available: true }; }, getIssue };
    const query = new QueryService(new MemoryStore(database), jira, githubEmpty, tools);
    const result = await query.run("Before I start DEMO-1042, show me the ticket details and create a branch name.");
    expect(getIssue).toHaveBeenCalledTimes(1);
    expect(result.output).toContain("DEMO-1042-atlas-cache-catalog-lookups");
    expect(result.sources).toContainEqual(expect.objectContaining({ provider: "Jira", status: "fresh" }));
    const entityCount = new MemoryStore(database).counts().total;
    await query.run("Before I start DEMO-1042, show me the ticket details and create a branch name.");
    expect(getIssue).toHaveBeenCalledTimes(2);
    expect(new MemoryStore(database).counts().total).toBe(entityCount);
    database.close();
  });

  it("fetches PR evidence then its linked Jira ticket before compilation", async () => {
    const database = openDatabase(":memory:");
    const calls: string[] = [];
    const github: GitHubClient = { mode: "live", async health() { return { available: true }; }, async getPullRequest() { calls.push("github"); return fixturePullRequest; } };
    const jira: JiraClient = { mode: "live", async health() { return { available: true }; }, async getIssue() { calls.push("jira"); return fixtureJiraIssue; } };
    const result = await new QueryService(new MemoryStore(database), jira, github, tools).run("Review https://github.com/example-org/sample-storefront/pull/42");
    expect(calls).toEqual(["github", "jira"]);
    expect(result.output).toContain("Linked ticket\nDEMO-1042");
    database.close();
  });

  it("expands a Jira ticket into every linked PR and stores discussion evidence", async () => {
    const database = openDatabase(":memory:");
    const memory = new MemoryStore(database);
    const getPullRequest = vi.fn(async (owner: string, repository: string, number: number) =>
      fixtureTicketPullRequests.find((pullRequest) => pullRequest.owner === owner && pullRequest.repository === repository && pullRequest.number === number) ?? null,
    );
    const jira: JiraClient = { mode: "fixture", async health() { return { available: true }; }, async getIssue() { return fixtureJiraIssueSecondary; } };
    const github: GitHubClient = { mode: "fixture", async health() { return { available: true }; }, getPullRequest };
    const result = await new QueryService(memory, jira, github, tools).run("Show details about DEMO-1043");

    expect(getPullRequest).toHaveBeenCalledTimes(4);
    expect(result.sources.filter(({ provider }) => provider === "GitHub")).toHaveLength(4);
    expect(result.output).toContain("Jira discussion (2)");
    expect(result.output).toContain("Linked pull requests (4)");
    expect(result.output).toContain("example-org/atlas-demo-store#203");
    expect(result.output).toContain("The sample approach is clear; please cover the fallback path.");
    expect(result.output).toContain("Can the demo include fallback coverage?");

    const ticket = memory.listEntities("jira_ticket").find(({ canonicalKey }) => canonicalKey === "jira:DEMO-1043")!;
    expect(memory.getEntityDetail(ticket.id)?.facts.filter(({ category }) => category === "jira_comment")).toHaveLength(2);
    const storefront = memory.listEntities("github_pull_request").find(({ canonicalKey }) => canonicalKey === "github:example-org/atlas-demo-store#203")!;
    expect(memory.getEntityDetail(storefront.id)?.facts).toEqual(expect.arrayContaining([
      expect.objectContaining({ category: "description" }),
      expect.objectContaining({ category: "review", text: expect.stringContaining("fallback path") }),
      expect.objectContaining({ category: "issue_comment", text: expect.stringContaining("fallback coverage") }),
      expect.objectContaining({ category: "commit" }),
      expect.objectContaining({ category: "changed_file" }),
    ]));
    database.close();
  });

  it("renders an explicit non-fresh partial result when Jira is unavailable", async () => {
    const database = openDatabase(":memory:");
    const jira: JiraClient = { mode: "live", async health() { return { available: false }; }, async getIssue() { throw new Error("Jira is not configured."); } };
    const result = await new QueryService(new MemoryStore(database), jira, githubEmpty, tools).run("Show details about DEMO-1042");
    expect(result.sources).toEqual([{ provider: "Jira", status: "error", message: "Jira is not configured." }]);
    expect(result.output).toContain("Required context unavailable");
    expect(result.sources).not.toContainEqual(expect.objectContaining({ status: "fresh" }));
    database.close();
  });

  it("keeps same-looking Jira and GitHub people as separate source identities", async () => {
    const database = openDatabase(":memory:");
    const memory = new MemoryStore(database);
    const jiraIssue = { ...fixtureJiraIssue, reporter: "Shared Name", assignee: "Shared Name", comments: [] };
    const pullRequest = { ...fixturePullRequest, author: "Shared Name", reviewers: [], reviewComments: [] };
    const jira: JiraClient = { mode: "fixture", async health() { return { available: true }; }, async getIssue() { return jiraIssue; } };
    const github: GitHubClient = { mode: "fixture", async health() { return { available: true }; }, async getPullRequest() { return pullRequest; } };
    const query = new QueryService(memory, jira, github, tools);
    await query.run("Show details about DEMO-1042");
    await query.run("Review https://github.com/example-org/sample-storefront/pull/42");
    const shared = memory.listEntities("person").filter(({ name }) => name === "Shared Name");
    expect(shared).toHaveLength(2);
    expect(shared.map(({ canonicalKey }) => canonicalKey).sort()).toEqual(["person:github:shared-name", "person:jira:shared-name"]);
    database.close();
  });
});
