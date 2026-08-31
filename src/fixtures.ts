export interface JiraIssue {
  key: string;
  summary: string;
  description: string;
  status: string;
  issueType: string;
  project: { id: string; name: string; branchAlias: string };
  sourceProject?: { id: string; name: string };
  reporter: string;
  assignee: string;
  comments: Array<{ id: string; author: string; body: string; createdAt?: string; updatedAt?: string }>;
  linkedIssues: string[];
  linkedPullRequests: Array<{ owner: string; repository: string; number: number; url: string; title?: string; status?: string; author?: string; commentCount?: number; updatedAt?: string }>;
  creator?: string;
  priority?: string;
  labels?: string[];
  components?: string[];
  parent?: string;
  updatedAt: string;
}

export interface PullRequestFixture {
  owner: string;
  repository: string;
  number: number;
  title: string;
  body: string;
  state: string;
  author: string;
  reviewers: string[];
  base: string;
  head: string;
  files: Array<{ path: string; status: string; patch: string }>;
  reviewComments: Array<{ author: string; body: string; path: string; line: number }>;
  reviews?: Array<{ author: string; body: string; state: string; submittedAt?: string }>;
  linkedTickets: string[];
  commits?: Array<{ sha: string; message: string; author: string }>;
  issueComments?: Array<{ author: string; body: string; createdAt?: string; updatedAt?: string }>;
  repositoryData?: { description: string | null; defaultBranch: string };
  updatedAt: string;
}

export interface ToolFixtureResult {
  tool: string;
  action: string;
  target: string;
  stdout: string;
  rawStdout?: string;
  sites?: string[];
  records?: Array<Record<string, string>>;
  stderr?: string;
  exitCode?: number;
  durationMs?: number;
  command?: string;
  args?: string[];
  shell?: false;
  sourceUrl?: string;
}

// Every record in this file is deliberately fictional and safe for public examples.
export const fixtureProject = {
  id: "atlas-demo",
  name: "Atlas Demo Store",
  aliases: ["atlas-demo", "atlas demo store", "atlas"],
  jiraProjects: ["DEMO"],
  githubRepositories: ["example-org/sample-storefront"],
  branchAlias: "atlas",
};

export const fixtureJiraIssue: JiraIssue = {
  key: "DEMO-1042",
  summary: "Cache catalog lookups",
  description: "Reduce repeated catalog lookups while preserving the rendered demo results.",
  status: "In Progress",
  issueType: "Story",
  project: { id: fixtureProject.id, name: fixtureProject.name, branchAlias: fixtureProject.branchAlias },
  reporter: "Reporter One",
  assignee: "Developer One",
  comments: [
    { id: "jira-comment-1", author: "Reporter One", body: "Please include a fixture-backed regression test for the demo behavior.", createdAt: "2026-08-29T15:10:00.000Z", updatedAt: "2026-08-29T15:10:00.000Z" },
  ],
  linkedIssues: [],
  linkedPullRequests: [],
  updatedAt: "2026-08-29T16:20:00.000Z",
};

export const fixturePullRequest: PullRequestFixture = {
  owner: "example-org",
  repository: "sample-storefront",
  number: 42,
  title: "DEMO-1042 Cache catalog lookups",
  body: "Adds a bounded cache to the synthetic catalog lookup path for DEMO-1042.",
  state: "open",
  author: "Developer One",
  reviewers: ["Reviewer One", "Reviewer Two"],
  base: "main",
  head: "DEMO-1042-atlas-cache-catalog-lookups",
  files: [
    {
      path: "src/catalog/cache.ts",
      status: "modified",
      patch: "Cache the stable field mapping after the first successful build.",
    },
  ],
  reviewComments: [
    {
      author: "Reviewer One",
      body: "Please add a test showing the cached and uncached demo results match.",
      path: "src/catalog/cache.ts",
      line: 42,
    },
  ],
  reviews: [{ author: "Reviewer One", body: "The synthetic fixture needs an explicit regression assertion before merging.", state: "COMMENTED", submittedAt: "2026-08-30T09:00:00.000Z" }],
  linkedTickets: ["DEMO-1042"],
  updatedAt: "2026-08-30T09:15:00.000Z",
};

export const fixtureJiraIssueSecondary: JiraIssue = {
  key: "DEMO-1043",
  summary: "Coordinate demo package changes",
  description: "Update the fictional storefront and its sample packages while keeping their demo behavior aligned.",
  status: "In Progress",
  issueType: "Story",
  project: { id: fixtureProject.id, name: fixtureProject.name, branchAlias: fixtureProject.branchAlias },
  reporter: "Reporter Two",
  assignee: "Developer One",
  comments: [
    { id: "jira-demo-1043-1", author: "Reporter Two", body: "Please keep the sample package changes linked to this demo ticket.", createdAt: "2026-08-26T09:00:00.000Z", updatedAt: "2026-08-26T09:00:00.000Z" },
    { id: "jira-demo-1043-2", author: "Developer One", body: "The sample storefront PR contains the illustrative implementation and discussion.", createdAt: "2026-08-27T12:00:00.000Z", updatedAt: "2026-08-27T12:00:00.000Z" },
  ],
  linkedIssues: [],
  linkedPullRequests: [
    { owner: "example-org", repository: "demo-commerce", number: 201, url: "https://github.com/example-org/demo-commerce/pull/201", title: "DEMO-1043 sample commerce change", status: "OPEN" },
    { owner: "example-org", repository: "demo-search", number: 202, url: "https://github.com/example-org/demo-search/pull/202", title: "DEMO-1043 sample search change", status: "OPEN" },
    { owner: "example-org", repository: "atlas-demo-store", number: 203, url: "https://github.com/example-org/atlas-demo-store/pull/203", title: "DEMO-1043 sample storefront implementation", status: "OPEN", commentCount: 5 },
    { owner: "example-org", repository: "demo-interop", number: 204, url: "https://github.com/example-org/demo-interop/pull/204", title: "DEMO-1043 sample interoperability change", status: "OPEN" },
  ],
  updatedAt: "2026-08-27T12:35:00.000Z",
};

function linkedPullRequest(repository: string, number: number, options: Partial<PullRequestFixture> = {}): PullRequestFixture {
  return {
    owner: "example-org",
    repository,
    number,
    title: `DEMO-1043 ${repository} change`,
    body: `Implements the ${repository} part of DEMO-1043 using only synthetic example data.`,
    state: "open",
    author: options.author ?? "Developer One",
    reviewers: options.reviewers ?? [],
    base: "main",
    head: `DEMO-1043-${repository}`,
    files: options.files ?? [{ path: `src/${repository}.ts`, status: "modified", patch: "Representative sanitized fixture patch." }],
    reviewComments: options.reviewComments ?? [],
    reviews: options.reviews ?? [],
    linkedTickets: ["DEMO-1043"],
    commits: options.commits ?? [{ sha: `${number}abc`, message: `DEMO-1043 Update ${repository}`, author: "Developer One" }],
    issueComments: options.issueComments ?? [],
    repositoryData: { description: `${repository} package`, defaultBranch: "main" },
    updatedAt: "2026-08-27T12:31:51.000Z",
  };
}

export const fixtureTicketPullRequests: PullRequestFixture[] = [
  linkedPullRequest("demo-commerce", 201),
  linkedPullRequest("demo-search", 202),
  linkedPullRequest("atlas-demo-store", 203, {
    reviewers: ["Reviewer Two"],
    reviews: [{ author: "Reviewer Two", body: "The sample approach is clear; please cover the fallback path.", state: "COMMENTED", submittedAt: "2026-08-27T11:00:00.000Z" }],
    issueComments: [
      { author: "Reviewer Two", body: "Can the demo include fallback coverage?", createdAt: "2026-08-27T10:00:00.000Z" },
      { author: "Developer One", body: "The synthetic fallback case is covered in the latest commit.", createdAt: "2026-08-27T11:30:00.000Z" },
    ],
  }),
  linkedPullRequest("demo-interop", 204),
];

export const fixtureStokerResult: ToolFixtureResult = {
  tool: "stoker",
  action: "list",
  target: "atlas-demo",
  stdout: "atlas-demo-staging\natlas-demo-staging-2",
  sites: ["atlas-demo-staging", "atlas-demo-staging-2"],
};
