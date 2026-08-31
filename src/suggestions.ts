export interface PromptSuggestion {
  label: string;
  prompt: string;
  keywords: string[];
  template?: string;
  contexts?: Array<"ticket" | "pullRequest" | "repository" | "project" | "subject" | "url">;
}

export const promptSuggestions: PromptSuggestion[] = [
  { label: "Review a PR", prompt: "Do a full code review of https://github.com/example-org/sample-storefront/pull/42", template: "Do a full code review of {{pullRequest}}", contexts: ["pullRequest"], keywords: ["review", "pr", "pull", "github"] },
  { label: "Check PR checks", prompt: "Check the CI status for https://github.com/example-org/sample-storefront/pull/42", template: "Check the CI status for {{pullRequest}}", contexts: ["pullRequest"], keywords: ["check", "checks", "ci", "status", "pr", "github"] },
  { label: "Review PR threads", prompt: "Inspect unresolved review threads on https://github.com/example-org/sample-storefront/pull/42", template: "Inspect unresolved review threads on {{pullRequest}}", contexts: ["pullRequest"], keywords: ["thread", "comment", "feedback", "review", "pr"] },
  { label: "Start a ticket", prompt: "I am about to start working on DEMO-1042", template: "I am about to start working on {{ticket}}", contexts: ["ticket"], keywords: ["start", "ticket", "jira", "ss-"] },
  { label: "Ticket details", prompt: "Show details about DEMO-1042", template: "Show details about {{ticket}}", contexts: ["ticket"], keywords: ["details", "ticket", "jira", "ss-"] },
  { label: "Create a branch", prompt: "Create a branch name for DEMO-1042", template: "Create a branch name for {{ticket}}", contexts: ["ticket"], keywords: ["branch", "ticket", "jira", "ss-"] },
  { label: "Plan ticket work", prompt: "Before I start DEMO-1042, show me the ticket details and create a branch name", template: "Before I start {{ticket}}, show me the ticket details and create a branch name", contexts: ["ticket"], keywords: ["plan", "multi", "start", "details", "branch"] },
  { label: "Find ticket owner", prompt: "Who is working on DEMO-1042?", template: "Who is working on {{ticket}}?", contexts: ["ticket"], keywords: ["who", "owner", "assignee", "ticket"] },
  { label: "Use Stoker", prompt: "Can you check what staging sites exist for atlas-demo using stoker?", template: "Can you check what staging sites exist for {{project}} using stoker?", contexts: ["project"], keywords: ["stoker", "staging", "site", "deployment", "atlas"] },
  { label: "List deployments", prompt: "Use stoker to list atlas-demo staging deployments", template: "Use stoker to list {{project}} staging deployments", contexts: ["project"], keywords: ["stoker", "list", "deployment", "staging"] },
  { label: "Search knowledge", prompt: "What do we know about Atlas Demo Store?", template: "What do we know about {{subject}}?", contexts: ["subject"], keywords: ["knowledge", "know", "remembered", "project", "atlas"] },
  { label: "Inspect repository", prompt: "What do we know about example-org/sample-storefront?", template: "What do we know about {{repository}}?", contexts: ["repository"], keywords: ["repository", "repo", "github", "know"] },
  { label: "Read a webpage", prompt: "Use the webpage reader to read and summarise https://example.com", template: "Use the webpage reader to read and summarise {{url}}", contexts: ["url"], keywords: ["read", "webpage", "url", "summarise"] },
];

export function pickPromptSuggestions(random: () => number = Math.random, count = 6): PromptSuggestion[] {
  return promptSuggestions
    .map((suggestion) => ({ suggestion, order: random() }))
    .sort((left, right) => left.order - right.order)
    .slice(0, count)
    .map(({ suggestion }) => suggestion);
}
