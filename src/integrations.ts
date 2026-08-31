import type { IntegrationStatus, ScoutMode } from "./config.js";
import { fixtureJiraIssue, fixtureJiraIssueSecondary, fixturePullRequest, fixtureStokerResult, fixtureTicketPullRequests, type JiraIssue, type PullRequestFixture, type ToolFixtureResult } from "./fixtures.js";

export interface JiraClient { readonly mode: ScoutMode; health(): Promise<{ available: boolean }>; getIssue(key: string): Promise<JiraIssue | null>; }
export interface GitHubClient { readonly mode: ScoutMode; health(): Promise<{ available: boolean }>; getPullRequest(owner: string, repository: string, number: number): Promise<PullRequestFixture | null>; }
export interface ToolRunner { readonly mode: ScoutMode; health(): Promise<{ available: boolean }>; run(tool: string, action: string, target: string): Promise<ToolFixtureResult | null>; }
export interface IntegrationCredentials {
  jira?: { baseUrl: string; email: string; token: string };
  github?: { token: string };
}

type Fetch = typeof fetch;

function documentNodeText(value: unknown): string {
  if (typeof value === "string") return value;
  if (!value || typeof value !== "object") return "";
  const record = value as Record<string, unknown>;
  const ownText = typeof record.text === "string" ? record.text : "";
  const children = Array.isArray(record.content) ? record.content.map(documentNodeText).join("") : "";
  const content = `${ownText}${children}`;
  if (record.type === "hardBreak") return "\n";
  if (record.type === "heading") return `${content.trimEnd()}${content.trimEnd().endsWith(":") ? "" : ":"}\n`;
  if (["paragraph", "listItem"].includes(String(record.type))) return `${content.trimEnd()}\n`;
  return content;
}

function documentText(value: unknown): string {
  return documentNodeText(value).trim();
}

async function responseJson(response: Response, provider: string): Promise<any> {
  if (response.status === 404) return null;
  if (!response.ok) throw new Error(`${provider} request failed: ${response.status}.`);
  return response.json();
}

function githubPullRequestReference(value: unknown): JiraIssue["linkedPullRequests"][number] | undefined {
  if (typeof value !== "string") return undefined;
  const match = /^https?:\/\/github\.com\/([^/\s]+)\/([^/\s]+)\/pull\/(\d+)/i.exec(value.trim());
  if (!match) return undefined;
  return { owner: match[1]!, repository: match[2]!, number: Number(match[3]), url: `https://github.com/${match[1]}/${match[2]}/pull/${match[3]}` };
}

function jiraPullRequests(remoteLinks: unknown, developmentDetails: unknown[]): JiraIssue["linkedPullRequests"] {
  const records: JiraIssue["linkedPullRequests"] = [];
  if (Array.isArray(remoteLinks)) {
    for (const link of remoteLinks) {
      const object = link?.object ?? {};
      const reference = githubPullRequestReference(object.url);
      if (reference) records.push({ ...reference, title: object.title });
    }
  }
  for (const response of developmentDetails) {
    for (const group of Array.isArray((response as any)?.detail) ? (response as any).detail : []) {
      for (const pullRequest of Array.isArray(group?.pullRequests) ? group.pullRequests : []) {
        const reference = githubPullRequestReference(pullRequest.url);
        if (!reference) continue;
        records.push({
          ...reference,
          title: pullRequest.name,
          status: pullRequest.status,
          author: pullRequest.author?.name ?? pullRequest.author?.username,
          commentCount: typeof pullRequest.commentCount === "number" ? pullRequest.commentCount : undefined,
          updatedAt: pullRequest.lastUpdate,
        });
      }
    }
  }
  return [...new Map(records.map((record) => [`${record.owner.toLowerCase()}/${record.repository.toLowerCase()}#${record.number}`, record])).values()];
}

export function createLiveJiraClient(config: IntegrationCredentials["jira"], fetchImpl: Fetch = fetch): JiraClient {
  const headers = config ? { Accept: "application/json", Authorization: `Basic ${Buffer.from(`${config.email}:${config.token}`).toString("base64")}` } : undefined;
  const request = async (path: string) => {
    if (!config || !headers) throw new Error("Jira is not configured.");
    return responseJson(await fetchImpl(`${config.baseUrl}${path}`, { headers, signal: AbortSignal.timeout(15_000) }), "Jira");
  };
  const optionalRequest = async (path: string) => {
    try { return await request(path); } catch { return null; }
  };
  const allComments = async (key: string) => {
    const comments: any[] = [];
    let startAt = 0;
    while (true) {
      const page = await request(`/rest/api/3/issue/${encodeURIComponent(key)}/comment?startAt=${startAt}&maxResults=100`);
      const values = Array.isArray(page?.comments) ? page.comments : [];
      comments.push(...values);
      const total = typeof page?.total === "number" ? page.total : comments.length;
      if (!values.length || comments.length >= total || values.length < 100) break;
      startAt += values.length;
    }
    return comments;
  };
  return {
    mode: "live",
    async health() { if (!config) return { available: false }; try { await request("/rest/api/3/myself"); return { available: true }; } catch { return { available: false }; } },
    async getIssue(key) {
      if (!config) throw new Error("Jira is not configured.");
      const fields = ["summary", "description", "status", "issuetype", "project", "reporter", "creator", "assignee", "priority", "labels", "components", "parent", "issuelinks", "updated"].join(",");
      const [issue, comments, remoteLinks] = await Promise.all([
        request(`/rest/api/3/issue/${encodeURIComponent(key)}?fields=${encodeURIComponent(fields)}`),
        allComments(key),
        optionalRequest(`/rest/api/3/issue/${encodeURIComponent(key)}/remotelink`),
      ]);
      if (!issue) return null;
      const developmentSummary = issue.id ? await optionalRequest(`/rest/dev-status/1.0/issue/summary?issueId=${encodeURIComponent(issue.id)}`) : null;
      const instanceTypes = Object.keys(developmentSummary?.summary?.pullrequest?.byInstanceType ?? {});
      const developmentDetails = issue.id ? await Promise.all(instanceTypes.map((applicationType) => optionalRequest(`/rest/dev-status/1.0/issue/detail?issueId=${encodeURIComponent(issue.id)}&applicationType=${encodeURIComponent(applicationType)}&dataType=pullrequest`))) : [];
      const source = issue.fields ?? {};
      return {
        key: issue.key,
        summary: source.summary ?? "Untitled Jira issue",
        description: documentText(source.description),
        status: source.status?.name ?? "Unknown",
        issueType: source.issuetype?.name ?? "Issue",
        project: { id: source.project?.key?.toLowerCase() ?? "unknown", name: source.project?.name ?? source.project?.key ?? "Unknown", branchAlias: source.project?.key?.toLowerCase() ?? "work" },
        reporter: source.reporter?.displayName ?? "Unknown",
        creator: source.creator?.displayName,
        assignee: source.assignee?.displayName ?? "Unassigned",
        priority: source.priority?.name,
        labels: source.labels ?? [],
        components: (source.components ?? []).map((component: any) => component.name),
        parent: source.parent?.key,
        comments: comments.map((comment: any) => ({ id: String(comment.id ?? comment.self ?? `${issue.key}:${comment.created ?? "comment"}`), author: comment.author?.displayName ?? "Unknown", body: documentText(comment.body), createdAt: comment.created, updatedAt: comment.updated })),
        linkedIssues: (source.issuelinks ?? []).flatMap((link: any) => [link.outwardIssue?.key, link.inwardIssue?.key]).filter(Boolean),
        linkedPullRequests: jiraPullRequests(remoteLinks, developmentDetails.filter(Boolean)),
        updatedAt: source.updated ?? new Date().toISOString(),
      };
    },
  };
}

export function createLiveGitHubClient(config: IntegrationCredentials["github"], fetchImpl: Fetch = fetch): GitHubClient {
  const headers = config ? { Accept: "application/vnd.github+json", Authorization: `Bearer ${config.token}`, "X-GitHub-Api-Version": "2022-11-28", "User-Agent": "Scout-local" } : undefined;
  const request = async (path: string) => {
    if (!config || !headers) throw new Error("GitHub is not configured.");
    return responseJson(await fetchImpl(`https://api.github.com${path}`, { headers, signal: AbortSignal.timeout(15_000) }), "GitHub");
  };
  const requestAll = async (path: string) => {
    const values: any[] = [];
    for (let page = 1; page <= 50; page += 1) {
      const separator = path.includes("?") ? "&" : "?";
      const batch = await request(`${path}${separator}per_page=100&page=${page}`);
      if (!Array.isArray(batch)) return values;
      values.push(...batch);
      if (batch.length < 100) break;
    }
    return values;
  };
  return {
    mode: "live",
    async health() { if (!config) return { available: false }; try { await request("/user"); return { available: true }; } catch { return { available: false }; } },
    async getPullRequest(owner, repository, number) {
      if (!config) throw new Error("GitHub is not configured.");
      const root = `/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repository)}`;
      const [pr, files, commits, reviews, reviewComments, issueComments, repositoryData] = await Promise.all([
        request(`${root}/pulls/${number}`), requestAll(`${root}/pulls/${number}/files`), requestAll(`${root}/pulls/${number}/commits`), requestAll(`${root}/pulls/${number}/reviews`), requestAll(`${root}/pulls/${number}/comments`), requestAll(`${root}/issues/${number}/comments`), request(root),
      ]);
      if (!pr) return null;
      const ticketText = [pr.title, pr.body, pr.head?.ref, ...(commits ?? []).map((commit: any) => commit.commit?.message), ...(issueComments ?? []).map((comment: any) => comment.body)].join(" ");
      return {
        owner, repository, number, title: pr.title, body: pr.body ?? "", state: pr.state,
        author: pr.user?.login ?? "unknown",
        reviewers: [...new Set([...(pr.requested_reviewers ?? []).map((reviewer: any) => reviewer.login), ...(reviews ?? []).map((review: any) => review.user?.login)].filter(Boolean))] as string[],
        base: pr.base?.ref ?? "", head: pr.head?.ref ?? "",
        files: (files ?? []).map((file: any) => ({ path: file.filename, status: file.status, patch: file.patch ?? "Patch unavailable" })),
        reviewComments: (reviewComments ?? []).map((comment: any) => ({ author: comment.user?.login ?? "unknown", body: comment.body ?? "", path: comment.path ?? "", line: comment.line ?? comment.original_line ?? 0 })),
        reviews: (reviews ?? []).map((review: any) => ({ author: review.user?.login ?? "unknown", body: review.body ?? "", state: review.state ?? "COMMENTED", submittedAt: review.submitted_at })),
        linkedTickets: [...new Set(ticketText.match(/\b[A-Z][A-Z0-9]+-\d+\b/g) ?? [])],
        commits: (commits ?? []).map((commit: any) => ({ sha: commit.sha, message: commit.commit?.message ?? "", author: commit.author?.login ?? commit.commit?.author?.name ?? "unknown" })),
        issueComments: (issueComments ?? []).map((comment: any) => ({ author: comment.user?.login ?? "unknown", body: comment.body ?? "", createdAt: comment.created_at, updatedAt: comment.updated_at })),
        repositoryData: { description: repositoryData?.description ?? null, defaultBranch: repositoryData?.default_branch ?? "main" },
        updatedAt: pr.updated_at ?? new Date().toISOString(),
      };
    },
  };
}

export function createIntegrationBoundaries(mode: ScoutMode, configured: IntegrationStatus, credentials: IntegrationCredentials = {}): { jira: JiraClient; github: GitHubClient; tools: ToolRunner } {
  if (mode === "fixture") return {
    jira: { mode, async health() { return { available: true }; }, async getIssue(key) { return [fixtureJiraIssue, fixtureJiraIssueSecondary].find((issue) => issue.key === key.toUpperCase()) ?? null; } },
    github: { mode, async health() { return { available: true }; }, async getPullRequest(owner, repository, number) { return [fixturePullRequest, ...fixtureTicketPullRequests].find((pullRequest) => owner.toLowerCase() === pullRequest.owner.toLowerCase() && repository.toLowerCase() === pullRequest.repository.toLowerCase() && number === pullRequest.number) ?? null; } },
    tools: { mode, async health() { return { available: true }; }, async run(tool, action, target) { return tool.toLowerCase() === "stoker" && action === "list" && target.toLowerCase() === fixtureStokerResult.target ? fixtureStokerResult : null; } },
  };
  return {
    jira: createLiveJiraClient(credentials.jira),
    github: createLiveGitHubClient(credentials.github),
    tools: { mode, async health() { return { available: false }; }, async run() { throw new Error("Live tool reads are introduced in Phase 05."); } },
  };
}
