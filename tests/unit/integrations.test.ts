import { describe, expect, it, vi } from "vitest";
import { createLiveGitHubClient, createLiveJiraClient } from "../../src/integrations.js";

const json = (value: unknown, status = 200) => new Response(JSON.stringify(value), { status, headers: { "content-type": "application/json" } });

describe("live integration normalization", () => {
  it("normalizes the narrow Jira issue contract without leaking credentials", async () => {
    const calls: Array<{ url: string; authorization: string | null }> = [];
    const fetcher = vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
      const url = String(input);
      calls.push({ url, authorization: new Headers(init?.headers).get("authorization") });
      if (url.includes("/comment")) return json({ comments: [{ author: { displayName: "Reviewer" }, body: { type: "doc", content: [{ type: "paragraph", content: [{ type: "text", text: "Check the cache." }] }] } }] });
      return json({ key: "DEMO-1042", fields: { summary: "Cache catalog lookups", description: { type: "doc", content: [{ type: "heading", content: [{ type: "text", text: "Summary" }] }, { type: "paragraph", content: [{ type: "text", text: "Improve indexing." }] }, { type: "heading", content: [{ type: "text", text: "Context:" }] }, { type: "paragraph", content: [{ type: "text", text: "Keep generated output stable." }] }] }, status: { name: "In Progress" }, issuetype: { name: "Story" }, project: { key: "DEMO", name: "Atlas Demo Store" }, reporter: { displayName: "Reporter" }, creator: { displayName: "Creator" }, assignee: { displayName: "Developer" }, priority: { name: "High" }, labels: ["performance"], components: [{ name: "Indexing" }], issuelinks: [{ outwardIssue: { key: "DEMO-6800" } }], updated: "2026-08-30T10:00:00.000Z", customfield_100: "Storefront" } });
    });
    const client = createLiveJiraClient({ baseUrl: "https://jira.example.test", email: "dev@example.test", token: "private-token" }, fetcher as typeof fetch);
    const issue = await client.getIssue("DEMO-1042");
    expect(issue).toMatchObject({ key: "DEMO-1042", description: "Summary:\nImprove indexing.\nContext:\nKeep generated output stable.", reporter: "Reporter", creator: "Creator", priority: "High", labels: ["performance"], linkedIssues: ["DEMO-6800"] });
    expect(issue?.comments).toEqual([expect.objectContaining({ author: "Reviewer", body: "Check the cache." })]);
    expect(calls).toHaveLength(3);
    expect(calls.every(({ authorization }) => authorization?.startsWith("Basic "))).toBe(true);
    expect(JSON.stringify(issue)).not.toContain("private-token");
  });

  it("paginates Jira comments and discovers pull requests through development details", async () => {
    const firstComments = Array.from({ length: 100 }, (_, index) => ({ id: String(index + 1), author: { displayName: `Person ${index}` }, body: `Comment ${index}`, created: "2026-08-30T10:00:00Z" }));
    const fetcher = vi.fn(async (input: string | URL | Request) => {
      const url = new URL(String(input));
      if (url.pathname.endsWith("/comment")) return Number(url.searchParams.get("startAt")) === 100
        ? json({ total: 101, comments: [{ id: "101", author: { displayName: "Final reviewer" }, body: "Final feedback" }] })
        : json({ total: 101, comments: firstComments });
      if (url.pathname.endsWith("/remotelink")) return json([{ object: { url: "https://github.com/example-org/atlas-demo-store/pull/203", title: "Remote fallback" } }]);
      if (url.pathname.endsWith("/summary")) return json({ summary: { pullrequest: { byInstanceType: { "oAuth-com.github.integration.production": { count: 2 } } } } });
      if (url.pathname.endsWith("/detail")) return json({ detail: [{ pullRequests: [
        { url: "https://github.com/example-org/atlas-demo-store/pull/203", name: "Storefront", status: "OPEN", author: { name: "Developer" }, commentCount: 5 },
        { url: "https://github.com/example-org/demo-commerce/pull/201", name: "Package", status: "OPEN" },
      ] }] });
      return json({ id: "10001", key: "DEMO-1043", fields: { summary: "Ticket", status: { name: "Open" }, issuetype: { name: "Story" }, project: { key: "DEMO", name: "Atlas Demo Store" }, reporter: { displayName: "Reporter" }, assignee: null, issuelinks: [], updated: "2026-08-30T10:00:00Z" } });
    });
    const issue = await createLiveJiraClient({ baseUrl: "https://jira.example.test", email: "dev@example.test", token: "private-token" }, fetcher as typeof fetch).getIssue("DEMO-1043");
    expect(issue?.comments).toHaveLength(101);
    expect(issue?.comments.at(-1)).toMatchObject({ id: "101", author: "Final reviewer", body: "Final feedback" });
    expect(issue?.linkedPullRequests).toEqual([
      expect.objectContaining({ owner: "example-org", repository: "atlas-demo-store", number: 203, title: "Storefront", commentCount: 5 }),
      expect.objectContaining({ owner: "example-org", repository: "demo-commerce", number: 201, title: "Package" }),
    ]);
  });

  it("normalizes GitHub PR evidence and extracts linked Jira keys", async () => {
    const paths: string[] = [];
    const fetcher = vi.fn(async (input: string | URL | Request) => {
      const url = new URL(String(input)); paths.push(url.pathname);
      if (url.pathname.endsWith("/pulls/42")) return json({ title: "DEMO-1042 Cache catalog lookups", body: "Implements the synthetic ticket", state: "open", user: { login: "author" }, base: { ref: "main" }, head: { ref: "DEMO-1042-cache" }, updated_at: "2026-08-30T10:00:00Z" });
      if (url.pathname.endsWith("/files")) return json([{ filename: "src/index.ts", status: "modified", patch: "diff" }]);
      if (url.pathname.endsWith("/commits")) return json([{ sha: "abc", commit: { message: "DEMO-1042 cache", author: { name: "Author" } }, author: { login: "author" } }]);
      if (url.pathname.endsWith("/reviews")) return json([{ user: { login: "reviewer" }, body: "Looks good with one request", state: "COMMENTED", submitted_at: "2026-08-30T11:00:00Z" }]);
      if (url.pathname.endsWith("/pulls/42/comments")) return json([{ user: { login: "reviewer" }, body: "Please test", path: "src/index.ts", line: 4 }]);
      if (url.pathname.endsWith("/issues/42/comments")) return json([{ user: { login: "manager" }, body: "Links DEMO-6800", created_at: "2026-08-30T12:00:00Z", updated_at: "2026-08-30T12:05:00Z" }]);
      return json({ description: "Sample storefront", default_branch: "main" });
    });
    const client = createLiveGitHubClient({ token: "private-token" }, fetcher as typeof fetch);
    const pullRequest = await client.getPullRequest("example-org", "sample-storefront", 42);
    expect(pullRequest).toMatchObject({ author: "author", reviewers: ["reviewer"], linkedTickets: ["DEMO-1042", "DEMO-6800"], repositoryData: { description: "Sample storefront", defaultBranch: "main" } });
    expect(pullRequest?.files[0]?.path).toBe("src/index.ts");
    expect(pullRequest?.reviews).toEqual([{ author: "reviewer", body: "Looks good with one request", state: "COMMENTED", submittedAt: "2026-08-30T11:00:00Z" }]);
    expect(pullRequest?.issueComments).toEqual([{ author: "manager", body: "Links DEMO-6800", createdAt: "2026-08-30T12:00:00Z", updatedAt: "2026-08-30T12:05:00Z" }]);
    expect(paths).toHaveLength(7);
    expect(JSON.stringify(pullRequest)).not.toContain("private-token");
  });

  it("reports missing live configuration without making network calls", async () => {
    const fetcher = vi.fn();
    const jira = createLiveJiraClient(undefined, fetcher as typeof fetch);
    await expect(jira.health()).resolves.toEqual({ available: false });
    await expect(jira.getIssue("DEMO-1042")).rejects.toThrow("Jira is not configured");
    expect(fetcher).not.toHaveBeenCalled();
  });
});
